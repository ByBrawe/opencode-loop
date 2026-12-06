import { createElement, insert, setProp } from "@opentui/solid"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { LoopStatusRpc } from "../status-rpc.js"
import { createLoopStatusController } from "./status-controller.js"

export function setupNativeLoopTui(context) {
  if (
    typeof context.ui?.slot !== "function" ||
    typeof context.client?.rpc !== "function" ||
    typeof context.data?.session?.get !== "function" ||
    typeof context.data?.listen !== "function"
  ) {
    throw new Error("Loop sidebar requires the OpenCode 2 native CLI slot, data and RPC APIs.")
  }

  const status = context.client.rpc(LoopStatusRpc)
  const cleanups = new Set()
  let closed = false

  // Native report commands use a separate presentation channel, not inbox messages.
  try {
    if(typeof status.events?.on==="function" && typeof context.ui?.router?.current==="function" && typeof context.ui?.dialog?.alert==="function"){
      const seen=new Set();let showing=false;
      const stopReports=status.events.on("report",event=>{
        const route=context.ui.router.current(),data=event?.data;
        if(closed||showing||route?.type!=="session"||!route.sessionID||data?.sessionID!==route.sessionID)return;
        const location=context.data.session.get(route.sessionID)?.location;
        if(!location?.directory||event.location?.directory!==location.directory||
          (event.location.workspaceID??"")!==(location.workspaceID??"")||
          typeof data.text!=="string"||data.text.length>16384||typeof data.reportedAt!=="number"||
          !Number.isFinite(data.reportedAt)||Math.abs(Date.now()-data.reportedAt)>300000||
          typeof event.id!=="string"||seen.has(event.id))return;
        if(seen.size>=128)seen.clear();seen.add(event.id);showing=true;
        try{void Promise.resolve(context.ui.dialog.alert({title:"OpenCode Loop",message:data.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,"")})).catch(()=>{}).finally(()=>{showing=false;});}
        catch{showing=false;}
      });
      cleanups.add(stopReports);
    }
  }catch{/* Optional presentation must not disable the working status view. */}

  // Use the client's read-only RPC instead of a server prompt. The local
  // argument-capable slash command is handled before server commands on 2.4.x.
  if (typeof context.keymap?.layer === "function" &&
      typeof context.ui?.router?.current === "function" &&
      typeof context.ui?.dialog?.alert === "function") {
    let activeReport
    let connectionEpoch = 0
    const selected = () => {
      const route = context.ui.router.current()
      if (route?.type !== "session" || typeof route.sessionID !== "string" ||
          !route.sessionID || route.sessionID.length > 256) return
      const location = context.data.session.get(route.sessionID)?.location
      if (typeof location?.directory !== "string" || !location.directory ||
          (location.workspaceID !== undefined && typeof location.workspaceID !== "string")) return
      return {sessionID: route.sessionID, location: {directory: location.directory,
        ...(location.workspaceID !== undefined ? {workspaceID: location.workspaceID} : {})}}
    }
    const stopReportEvents = context.data.listen(({details}) => {
      if (details?.type === "server.connected" ||
          (details?.type === "session.deleted" && (details.data?.sessionID ?? details.data?.id) === activeReport?.scope.sessionID)) {
        connectionEpoch++
        activeReport?.abort.abort()
      }
    })
    const showReport = async (input) => {
      if (closed) return
      const previous = activeReport
      activeReport = undefined
      previous?.abort.abort()
      if (typeof input === "string" && input.trim()) {
        await context.ui.dialog.alert({title: "OpenCode Loop", message: "Usage: /loop-status"})
        return
      }
      const scope = selected()
      if (!scope) {
        await context.ui.dialog.alert({title: "OpenCode Loop", message: "Open an existing session with a known location first."})
        return
      }
      const epoch = connectionEpoch
      const abort = new AbortController()
      const report = {scope, abort}
      activeReport = report
      const current = () => !closed && activeReport === report &&
        connectionEpoch === epoch && JSON.stringify(selected()) === JSON.stringify(scope)
      let timeout
      const cancelled = new Promise((_, reject) => {
        abort.signal.addEventListener("abort", () => reject(new Error("Loop status request cancelled")), {once: true})
      })
      try {
        let text
        try {
          timeout = setTimeout(() => abort.abort(), 5000)
          const payload = await Promise.race([
            cancelled,
            Promise.resolve().then(() => {
              if (!current() || abort.signal.aborted) throw new Error("Loop status session changed")
              return status.read({sessionID: scope.sessionID}, {location: scope.location, signal: abort.signal})
            }),
          ])
          if (!current() || abort.signal.aborted) return
          if (payload?.schemaVersion !== 1 || payload.sessionID !== scope.sessionID ||
              payload.directory !== scope.location.directory || typeof payload.text !== "string" ||
              payload.text.length > 4096) throw new Error("Mismatched Loop status response")
          text = payload.text
        } catch {
          if (!current()) return
          text = "Server Loop status unavailable. Check the plugin registration or reload OpenCode."
        } finally {
          clearTimeout(timeout)
        }
        if (current()) await context.ui.dialog.alert({title: "OpenCode Loop status", message: text})
      } finally {
        if (activeReport === report) activeReport = undefined
      }
    }
    const disposeReport = () => {
      activeReport?.abort.abort()
      activeReport = undefined
      stopReportEvents()
    }
    try {
      context.keymap.layer(() => ({
        mode: "global",
        commands: [{id: "bybrawe.loop.status", title: "Show Loop status", group: "Loop",
          palette: true, slash: {name: "loop-status", arguments: true}, run: showReport}],
      }))
      cleanups.add(disposeReport)
    } catch {
      disposeReport()
    }
  }

  const unregister = context.ui.slot({
    append: "sidebar.content",
    render: (props) => {
      if (closed) return null

      // Public OpenTUI render primitives, so published JS needs no JSX compiler.
      const element = createElement("text")
      setProp(element, "fg", context.theme.text.base)
      const [text, setText] = createSignal("OpenCode Loop\nLoading server status...")
      insert(element, text)

      const controller = createLoopStatusController({
        read: (input, options) => status.read(input, options),
        publish: setText,
      })

      const stop = context.data.listen(({ details }) => {
        if (details.type === "server.connected") {
          controller.reconnect()
          return
        }
        const sessionID =
          details.data?.sessionID ??
          details.data?.session?.id ??
          (details.type === "session.deleted" ? details.data?.id : undefined)
        if (sessionID) controller.invalidate(sessionID)
      })

      let released = false
      const release = () => {
        if (released) return
        released = true
        controller.dispose()
        stop()
        cleanups.delete(release)
      }
      cleanups.add(release)
      onCleanup(release)

      createEffect(() => {
        const sessionID = props.sessionID
        const session = context.data.session.get(sessionID)
        // Never substitute the TUI process's own directory for a remote,
        // missing or differently located session.
        void controller.select(sessionID, session?.location)
      })

      return element
    },
  })

  return () => {
    if (closed) return
    closed = true
    const errors = []
    for (const release of [...cleanups]) {
      try {
        release()
      } catch (error) {
        errors.push(error)
      }
    }
    try {
      unregister()
    } catch (error) {
      errors.push(error)
    }
    if (errors.length) throw new AggregateError(errors, "Loop sidebar cleanup failed")
  }
}
