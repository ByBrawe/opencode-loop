import path from "node:path"
import { createNativeSessionLocationGuard } from "./session-location.js"
import { createNativeShellHost } from "./native-shell.js"
import { createNativeLoopRuntime, sendNativeLoopReport } from "./native-runtime.js"
import { nativeOpenCodeGoalReservesSession, byBraweGoalPluginInstalled } from "./native-companion.js"
import { createOpenCode2EventBridge } from "./event-bridge.js"
import { registerOpenCode2LoopCommands, OPENCODE_LOOP_V2_PRESET_NAMES, commandArguments } from "./commands.js"
import { registerLoopStatusRpc } from "./status-rpc.js"
import { readLoopLogTail, appendLoopLog } from "../core/process.js"
import { stateDir } from "../core/state.js"
import { initializeProgressFile } from "../core/progress.js"

const HELP = `OpenCode Loop: native OpenCode 2 runtime
/loop 0s <task> --max-runs 3
/loop 0s <task> --resume-on-failure --max-failures 5
/loop 5m <task> --verify "npm test" --pause-on-verify-fail
/loop --watch progress.md <task>
/loop 0s <task> --prompt-file instructions.md --include-file progress.md
/loop 0s <task> --progress-file TASK.md --until-checklist-complete --verify "npm test"
/loop 0s <task> --compact-every 3
/loop 5m --shell npm test
/loop 15m --compact /compact
Presets: /loop-dev, /loop-testfix, /loop-progress, /loop-safe-dev, /loop-ask, /loop-prompt, /loop-command, /loop-cmd, /loop-shell, /loop-compact.
/loop-init [progress.md] creates a missing project-local progress file without overwriting existing data.
Controls: /loop-now, /loop-pause, /loop-resume, /loop-stop, /loop-remove, /loop-clear, /loop-status, /loop-export.
Preflight, postrun, notifications, stop files, completion markers, runtime/failure/run limits, branches and checkpoints are supported.
--progress-file alone is context, not a stop condition. --until-checklist-complete is an explicit host-verified stop condition; missing/unsafe/no-task files pause for review, and --verify must have passed before stopping.
Invoke /loop-stop or /loop-clear as native USER commands. Having an assistant print the slash command does not execute it.
Scheduled shell commands run as bounded local child processes managed by Loop; OpenCode 2's ctx.shell surface is a hook API, not a shell-execution method.
Manual /loop-compact, --compact and --compact-every use public session.compact when the V2 host exposes it. Loop matches the admitted manual compaction inputID and waits for host completion; older hosts without this capability reject the job before creation. Automatic compaction stays host-owned.
An unfinished native OpenCode /goal or separately installed ByBrawe Goal reserves its session; Loop will not override it.
--timeout pauses future iterations without aborting the current native model/tool/compaction operation.
--resume-on-failure requeues only delivered native prompt execution failures with an exponential backoff (5s up to 5m, extended by a valid provider retry-after up to 15m) and pauses after --max-failures consecutive failures (default 5); interruptions, uncertain admissions, explicit authentication/permission/quota stops and permanent provider errors still pause for review.
--safe is a command heuristic, not a sandbox. --dry-run does not dispatch or run hooks.
Native sessions stay serialized; --allow-overlap is rejected.
OpenCode 2.2.x provides native /goal; ByBrawe Goal is optional and separately managed. Legacy Loop Goal state is not silently migrated.
An uncertain admission after a restart is paused for review instead of being replayed automatically.`

// Only freshly tagged, text-only Loop display messages are eligible. Never
// infer ownership from text or the shared Loop prompt marker. Unknown metadata
// (including any Goal lifecycle marker), media and tool parts are preserved.
function isNativeLoopDisplayMessage(message) {
  if (message?.role !== "user") return false
  const metadata = message.metadata
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
      metadata.opencode_loop_v2 !== true || metadata.opencode_loop_report !== "v1" ||
      Object.keys(metadata).some(key => key !== "opencode_loop_v2" && key !== "opencode_loop_report")) return false
  const content = message.content
  return typeof content === "string" || (Array.isArray(content) && content.length > 0 &&
    content.every(part => part?.type === "text" && typeof part.text === "string"))
}

// Public request hooks expose stored metadata on newer hosts. This only edits
// the mutable request projection, not transcript, inbox, scheduler or Goal state.
// Keep a real user boundary: a report-only/opaque window is not safe to trim.
function filterNativeLoopDisplayMessages(event) {
  if (!Array.isArray(event?.messages)) return false
  const messages = event.messages
  const filtered = messages.filter(message => !isNativeLoopDisplayMessage(message))
  if (filtered.length === messages.length || !filtered.some(message => message?.role === "user")) return false
  event.messages = filtered
  return true
}

async function cleanup(value) {
  if (typeof value === "function") await value()
  else if (typeof value?.dispose === "function") await value.dispose()
  else if (typeof value?.unsubscribe === "function") await value.unsubscribe()
}

export const OpenCodeLoopNativePlugin = Object.freeze({
  id: "@bybrawe/opencode-loop",
  async setup(ctx) {
    for (const [label, fn] of [["session.get", ctx?.session?.get], ["session.prompt", ctx?.session?.prompt], ["session.hook", ctx?.session?.hook], ["event.subscribe", ctx?.event?.subscribe], ["command.transform", ctx?.command?.transform]]) {
      if (typeof fn !== "function") throw new Error(`Native OpenCode Loop requires ${label}; use OpenCode 2.0.18 or newer.`)
    }
    const directory = String(ctx.location?.directory || "").trim()
    if (!directory) throw new Error("Native OpenCode Loop requires a project directory")
    const lifecycleAbort = new AbortController();
    // Losing the event stream revokes scheduling, not access to local controls.
    // A separate lifetime abort cancels location checks only during disposal.
    const locationAbort = new AbortController();
    const ownsSession = createNativeSessionLocationGuard({
      directory, workspaceID: ctx.location?.workspaceID,
      getSession: (input) => ctx.session.get(input),
      signals: [locationAbort.signal],
    })
    const registrations = []
    // The sidebar is a read-only optional *view* of scheduler-owned state.
    // RPC failure must never prevent native /loop or /goal coexistence.
    let runtime
    let statusRpcState = "unsupported"
    const reportFilterHooks = []
    let stopStatusRpc = async () => {}
    try {
      stopStatusRpc = await registerLoopStatusRpc(ctx, sessionID => runtime ? runtime.hasAdmission(sessionID) : true, () => runtime?.eventStreamAvailable() === true)
      statusRpcState = typeof ctx.rpc?.register === "function" ? "registered" : "unsupported"
    } catch (error) {
      statusRpcState = "unavailable"
      await appendLoopLog(directory, "v2-status-rpc-unavailable", {
        message: String(error?.message || error),
      }).catch(() => {})
    }
    registrations.push(() => stopStatusRpc())
    if (statusRpcState === "registered") {
      await appendLoopLog(directory, "v2-status-rpc-ready", { host: ctx.app?.version || "unknown" }).catch(() => {})
    }
    const prompt = (request) => ctx.session.prompt({ ...request, delivery: request.delivery || "queue", metadata: { ...request.metadata, opencode_loop_v2: true } })
    const localReport = request => {
      if (typeof stopStatusRpc.report !== "function") throw new Error("Loop local reports unavailable. Reload a matching plugin; no model message was sent.");
      return stopStatusRpc.report(request);
    };
    const shellHost = createNativeShellHost({
      directory,
      onTerminal: (event) => runtime.onEvent(event),
      onError: (error) => { void appendLoopLog(directory, "v2-shell-error", { message: String(error?.message || error) }).catch(() => {}) },
    })
    runtime = createNativeLoopRuntime({
      directory,
      scopeAllowed: (scope) => ownsSession(scope.sessionID),
      nativeGoalReservesSession: (sessionID) => nativeOpenCodeGoalReservesSession(ctx, sessionID),
      dedicatedGoalInstalled: () => byBraweGoalPluginInstalled(ctx),
      prompt,
      report: localReport,
      command: typeof ctx.session.command === "function" ? (request) => ctx.session.command({ sessionID: request.sessionID, name: request.command, text: request.arguments || "", delivery: request.delivery || "queue" }) : undefined,
      wait: typeof ctx.session.wait === "function" ? (request) => ctx.session.wait(request) : undefined,
      // Current V2 exposes public session.compact; older hosts may not.
      // Shell execution and inbox cancellation remain separate from SessionDomain.
      compact: typeof ctx.session.compact === "function" ? (request) => ctx.session.compact(request) : undefined,
      shell: (request) => shellHost.dispatch(request),
      cancel: undefined,
      onError: (error) => { void appendLoopLog(directory, "v2-native-error", { message: String(error?.message || error) }).catch(() => {}) },
    })
    const bridge = createOpenCode2EventBridge({ directory, workspaceID:ctx.location?.workspaceID, allowInboxCommands: false, onStreamLost: () => {
      runtime.suspendEventStream();
      lifecycleAbort.abort();
      void appendLoopLog(directory, "v2-native-event-stream-lost", { message: "New Loop work blocked until plugin reload; unresolved admissions retained." }).catch(() => {});
    }, onEvent: async (event) => {
      if (event.sessionID && !(event.kind === "session" && event.action === "deleted") && !await ownsSession(event.sessionID)) {
        runtime.suspendSession(event.sessionID);
        return false;
      }
      return runtime.onEvent(event)
    }, onError: (error) => { void appendLoopLog(directory, "v2-native-event-error", { message: String(error?.message || error) }).catch(() => {}) } })
    let closed = false
    let disposeTask
    function dispose() {
      if (disposeTask) return disposeTask
      closed = true
      disposeTask = Promise.resolve().then(async () => {
        const errors = []
        // Stop accepting events before aborting next(); iterator.return() alone
        // cannot wake an async generator blocked on a public server stream.
        const stopped = bridge.dispose("native-plugin-disposed").catch((error) => { errors.push(error) })
        lifecycleAbort.abort();
        locationAbort.abort();
        // Stop native scheduling and terminate owned shell children together.
        // Waiting on the runtime first can strand a shell-dependent task.
        const shutdown = await Promise.allSettled([runtime.dispose(), shellHost.dispose(), stopped]);
        for (const item of shutdown) if (item.status === "rejected") errors.push(item.reason);
        for (const registration of [...registrations].reverse()) {
          try { await cleanup(registration) } catch (error) { errors.push(error) }
        }
        if (errors.length) throw new AggregateError(errors, "Native Loop cleanup failed")
      })
      return disposeTask
    }
    async function execute({ name, sessionID, arguments: argumentsText }) {
      if (closed) throw new Error("Native Loop is disposed")
      if (!await ownsSession(sessionID)) throw new Error("Native Loop cannot resolve this session in the plugin location; use its own project/worktree.")
      if (closed) throw new Error("Native Loop is disposed")
      // SDK CommandDefinition.execute returns void. A server-only caller cannot
      // render a local status dialog; never turn this read into a user prompt.
      if (name === "loop-status") throw new Error("Loop status is a local view. Use the TUI Loop status command/sidebar or Desktop /loop-panel; this server command does not enqueue a message.");
      if (name === "loop-init") {
        const output = await initializeProgressFile(directory, argumentsText)
        const text=output.created ? `Created ${output.file}.` : `${output.file} already exists; preserved unchanged.`;
        try {
          if (closed || !await ownsSession(sessionID)) throw new Error("Session changed after progress file initialization");
          await sendNativeLoopReport(localReport,{sessionID,text},()=>!closed);
          return {handled:true,accepted:true,...output};
        } catch(error) {
          await appendLoopLog(directory,"v2-init-report-unavailable",{sessionID,message:String(error?.message||error)}).catch(()=>{});
          return {handled:true,accepted:true,...output,warning:text+" Report delivery was not confirmed."};
        }
      }
      if (["loop-help", "loop-doctor", "loop-logs"].includes(name)) {
        const text = name === "loop-logs"
          ? await readLoopLogTail(path.join(stateDir(directory), "loop.log"),60)
          : name === "loop-doctor"
            ? `Native OpenCode Loop\nHost: ${ctx.app?.version || "unknown"}\nDirectory: ${directory}\nPrompt hooks: enabled\nCompaction ownership: native host\nDelivery: durable queue\nScheduled timers: ${runtime.scheduledCount()}\nEvent stream: ${runtime.eventStreamAvailable() ? "connected" : "unavailable; reload OpenCode"}\nSidebar RPC: ${statusRpcState}\nReport request hooks: ${reportFilterHooks.join(", ") || "unsupported"} (metadata-dependent)\nUse /loop-status for paused/admitted job state.`
            : HELP
        if (closed || !await ownsSession(sessionID)) throw new Error("Loop report session location changed.");
        await sendNativeLoopReport(localReport,{sessionID,text},()=>!closed);
        return { handled: true, accepted: true };
      }
      const event = { kind: "command", action: "executed", directory, sessionID, name, arguments: argumentsText }
      const result = await runtime.onEvent(event)
      if (result?.accepted === false) throw new Error(result.error || result.blockers?.join(" ") || "Loop command rejected")
      const shouldWake = result?.releasedReservation || (result?.job ? result.job.immediate !== false : ["loop-now", "loop-resume"].includes(name))
      if (result?.accepted && shouldWake && !result.warning) {
        try {
          const wake=await runtime.wake(event);
          if (wake?.accepted===false || wake?.reason==="event-stream-unavailable" || wake?.reason==="disposed") {
            return {...result,warning:"Loop change was saved, but the wake could not be confirmed. Inspect /loop-status before retrying."};
          }
        } catch(error) {
          await appendLoopLog(directory,"v2-command-wake-unavailable",{sessionID,message:String(error?.message||error)}).catch(()=>{});
          return {...result,warning:"Loop change was saved, but the wake could not be confirmed. Inspect /loop-status before retrying."};
        }
      }
      return result;
    }
    try {
      registrations.push(await ctx.session.hook("prompt", async (event) => {
        if (closed || event.metadata?.opencode_loop_v2 === true) return;
        if (!await ownsSession(event.sessionID)) { runtime.suspendSession(event.sessionID); return; }
        if (closed) return;
        return runtime.onEvent({kind:"foreground",directory,sessionID:event.sessionID});
      }));
      // Invalid location observations must suspend scheduling in hooks as
      // well as in stream events.
      try {
        registrations.push(await ctx.session.hook("experimental.idle", async (event) => {
          if (closed || !Array.isArray(event?.background)) return;
          if (!await ownsSession(event.sessionID)) { runtime.suspendSession(event.sessionID); return; }
          if (closed) return;
          return runtime.onEvent({kind:"background",directory,sessionID:event.sessionID,
            pending:event.background.some(job=>job?.sessionID===event.sessionID)});
        }));
      } catch {
        // Legacy V2 hooks do not expose background information.
      }
      registrations.push(await ctx.session.hook("compaction", async (event) => {
        if (closed) return;
        if (!await ownsSession(event.sessionID)) { runtime.suspendSession(event.sessionID); return; }
        if (!closed) return runtime.onEvent({kind:"compaction",action:"started",directory,sessionID:event.sessionID});
      }));
      // Older request hooks may exist without message metadata. In that
      // case the filter is a no-op. Registration failure must not disable Loop.
      for (const hook of ["context", "compaction", "generate", "title"]) {
        try {
          registrations.push(await ctx.session.hook(hook, async (event) => {
            if (!closed) filterNativeLoopDisplayMessages(event)
          }))
          reportFilterHooks.push(hook)
        } catch {
          // Optional presentation capability only; preserve legacy behavior.
        }
      }
      registrations.push(await ctx.command.transform((draft) => {
        registerOpenCode2LoopCommands(draft, { execute })
        if (typeof draft.add !== "function") return
        for (const name of [...OPENCODE_LOOP_V2_PRESET_NAMES, "loop-init"]) {
          draft.add({
            name,
            description: name === "loop-init" ? "Create a missing project-local progress file." : `Native Loop ${name.slice(5)} preset`,
            execute: (input) => execute({ name, sessionID: input.sessionID, arguments: commandArguments(input) }),
          })
        }
      }))
      await bridge.attach(() => ctx.event.subscribe({ signal: lifecycleAbort.signal }))
      await appendLoopLog(directory, "v2-native-ready", { host: ctx.app?.version || "unknown" })
      return dispose
    } catch (error) {
      await dispose().catch(() => {})
      throw error
    }
  },
})

export default OpenCodeLoopNativePlugin
