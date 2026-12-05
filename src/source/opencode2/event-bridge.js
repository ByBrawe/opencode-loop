import path from "node:path"
import { normalizeOpenCodeEvent } from "../runtime/events.js"
import { createSessionRuntimeManager } from "../runtime/session-manager.js"
import { normalizeOpenCode2NativeEvent } from "./events.js"

function cleanupRegistration(registration) {
  if (typeof registration === "function") return registration
  if (!registration || typeof registration !== "object") return undefined
  for (const key of ["dispose", "unsubscribe", "close"]) {
    if (typeof registration[key] === "function") return registration[key].bind(registration)
  }
  return undefined
}

function eventStream(registration) {
  const stream = registration?.stream ?? registration
  if (!stream || typeof stream[Symbol.asyncIterator] !== "function") {
    throw new TypeError("OpenCode 2 event subscribe must return an async event stream")
  }
  return stream
}

function sameDirectory(expected, actual) {
  if (!expected || !actual) return true;
  if (!path.isAbsolute(String(expected)) || !path.isAbsolute(String(actual))) return false;
  return path.relative(path.resolve(String(expected)),path.resolve(String(actual))) === "";
}

export function createOpenCode2EventBridge({
  directory,
  workspaceID,
  allowInboxCommands = true,
  onEvent = async () => {},
  onError = () => {},
  onStreamLost = () => {},
  runtimeManager = createSessionRuntimeManager(),
} = {}) {
  if (typeof onEvent !== "function") throw new TypeError("OpenCode 2 event bridge requires onEvent to be a function")
  if (typeof onError !== "function") throw new TypeError("OpenCode 2 event bridge requires onError to be a function")

  let registration
  let iterator
  let iteratorClosed = false
  let pump
  let attached = false
  let attaching = false
  let stopped = false
  let disposed = false
  let managerDisposed = false
  let disposal
  let queue = Promise.resolve()
  const sessionDirectories = new Map()
  const seenEventIDs = new Set()

  function report(error) {
    try { onError(error) } catch {}
  }

  async function closeWithin(label, work, timeoutMs = 5000) {
    let timer
    try {
      return await Promise.race([
        Promise.resolve().then(work),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Loop " + label + " did not settle during cleanup")), timeoutMs)
        }),
      ])
    } finally { clearTimeout(timer) }
  }

  function loseStream(error) {
    if (stopped) return
    stopped = true
    if (error) report(error)
    try { onStreamLost() } catch (failure) { report(failure) }
  }

  function disposeManager(reason) {
    if (managerDisposed) return false
    managerDisposed = true
    return runtimeManager.dispose(reason)
  }

  async function closeIterator() {
    if (iteratorClosed) return false
    iteratorClosed = true
    const current = iterator
    iterator = undefined
    if (typeof current?.return === "function") await closeWithin("event iterator", () => current.return())
    return Boolean(current)
  }

  function normalize(raw) {
    const current = normalizeOpenCode2NativeEvent(raw) || normalizeOpenCodeEvent(raw)
    if (!current) return undefined
    const sessionID = current.sessionID
    const rememberedDirectory = sessionID ? sessionDirectories.get(sessionID) : undefined
    const eventDirectory = current.directory || rememberedDirectory || directory
    const event = eventDirectory === current.directory
      ? current
      : Object.freeze({ ...current, directory: eventDirectory })
    return event
  }

  async function process(raw) {
    if (stopped) return undefined
    if (!allowInboxCommands && raw?.type === "session.inbox.enqueued") return undefined
    const event = normalize(raw)
    if (!event || !sameDirectory(directory, event.directory)) return undefined
    // Only reject an explicitly different workspace. Older events may omit
    // workspace identity; native session.get still verifies those events.
    const eventWorkspace=raw?.location?.workspaceID ?? raw?.data?.location?.workspaceID;
    if (eventWorkspace!=null && eventWorkspace!==(workspaceID??"")) return undefined
    if (typeof raw?.id === "string") {
      const key=JSON.stringify([raw.type,event.sessionID,eventWorkspace??null,raw.id]);
      if (seenEventIDs.has(key)) return undefined
      seenEventIDs.add(key)
      if (seenEventIDs.size > 2048) seenEventIDs.delete(seenEventIDs.values().next().value)
    }

    const runtime = event.sessionID ? runtimeManager.observeExternal(event.sessionID) : undefined
    const observed=await onEvent(event, runtime)
    if (stopped || observed === false) return undefined
    // A rejected or foreign event must not poison the location cache.
    if (event.sessionID && event.directory && observed !== false) sessionDirectories.set(event.sessionID,event.directory)

    if (event.kind === "session" && event.action === "deleted") {
      sessionDirectories.delete(event.sessionID)
      runtimeManager.remove(event.sessionID, { expectedRuntime: runtime, reason: "session-deleted" })
    }

    if (event.kind === "server" && event.action === "disposed") {
      loseStream()
      sessionDirectories.clear()
      disposeManager("server-disposed")
    }

    return event
  }

  function dispatch(raw) {
    if (stopped) return Promise.resolve(undefined)
    const result = queue.then(() => process(raw))
    queue = result.catch(() => undefined)
    return result
  }

  function callback(raw) {
    const pending = dispatch(raw)
    return pending.catch(error => { loseStream(error); return undefined })
  }

  async function consume(stream) {
    let current
    try {
      current = stream[Symbol.asyncIterator]()
      iterator = current
      iteratorClosed = false
      while (!stopped) {
        const next = await current.next()
        if (next?.done) break
        await dispatch(next?.value)
      }
    } catch (error) {
      loseStream(error)
    } finally {
      // EOF and handler failures permanently revoke the observations used by
      // this instance. Ignore further callbacks even if unsubscription fails.
      loseStream()
      if (!iteratorClosed) await closeIterator().catch(report)
      if (iterator === current) iterator = undefined
    }
  }

  async function attach(subscribe) {
    if (disposed || stopped) throw new Error("OpenCode 2 event bridge is stopped")
    if (attached || attaching) throw new Error("OpenCode 2 event bridge is already attached")
    if (typeof subscribe !== "function") throw new TypeError("OpenCode 2 event bridge requires an event subscribe function")

    attaching = true
    try {
      const callbackMode = subscribe.length > 0
      const next = await (callbackMode ? subscribe(callback) : subscribe())
      if (disposed || stopped) {
        const cleanup = cleanupRegistration(next)
        if (cleanup) await closeWithin("late subscription", cleanup).catch(report)
        throw new Error("OpenCode 2 event bridge stopped during subscription")
      }
      registration = next
      const stream = callbackMode ? undefined : eventStream(registration)
      attached = true
      if (stream) pump = consume(stream)
      return registration
    } finally { attaching = false }
  }

  function dispose(reason = "bridge-disposed") {
    if (disposal) return disposal
    disposed = true
    stopped = true
    disposal = Promise.resolve().then(async () => {
      const failures = []
      const cleanup = cleanupRegistration(registration)
      registration = undefined
      try {
        // Unsubscribe first: some iterators cannot return until their source
        // is closed. Both waits are bounded for a non-cooperative host.
        const closed = await Promise.allSettled([
          cleanup ? closeWithin("event subscription", cleanup) : Promise.resolve(),
          closeIterator(),
        ])
        for (const item of closed) if (item.status === "rejected") failures.push(item.reason)
        try { await closeWithin("event pump", () => Promise.allSettled([pump, queue]), 35000) }
        catch (error) { failures.push(error) }
      } finally {
        sessionDirectories.clear()
        seenEventIDs.clear()
        disposeManager(reason)
      }
      if (failures.length) throw new AggregateError(failures, "Loop event bridge cleanup incomplete")
      return true
    })
    return disposal
  }

  return Object.freeze({
    attach,
    dispatch,
    dispose,
    runtimeManager,
    isAttached: () => attached,
    isDisposed: () => disposed,
  })
}
