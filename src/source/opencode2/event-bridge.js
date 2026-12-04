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
  if (!expected || !actual) return true
  return String(expected) === String(actual)
}

export function createOpenCode2EventBridge({
  directory,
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
  let stopped = false
  let disposed = false
  let managerDisposed = false
  let queue = Promise.resolve()
  const sessionDirectories = new Map()
  const seenEventIDs = new Set()

  function report(error) {
    try { onError(error) } catch {}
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
    if (typeof current?.return === "function") await current.return()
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
    if (sessionID && event.directory) sessionDirectories.set(sessionID, event.directory)
    return event
  }

  async function process(raw) {
    if (stopped) return undefined
    if (!allowInboxCommands && raw?.type === "session.inbox.enqueued") return undefined
    const event = normalize(raw)
    if (!event || !sameDirectory(directory, event.directory)) return undefined
    if (typeof raw?.id === "string") {
      if (seenEventIDs.has(raw.id)) return undefined
      seenEventIDs.add(raw.id)
      if (seenEventIDs.size > 2048) seenEventIDs.delete(seenEventIDs.values().next().value)
    }

    const runtime = event.sessionID ? runtimeManager.observeExternal(event.sessionID) : undefined
    await onEvent(event, runtime)

    if (event.kind === "session" && event.action === "deleted") {
      sessionDirectories.delete(event.sessionID)
      runtimeManager.remove(event.sessionID, { expectedRuntime: runtime, reason: "session-deleted" })
    }

    if (event.kind === "server" && event.action === "disposed") {
      stopped = true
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
    pending.catch(report)
    return pending.catch(() => undefined)
  }

  async function consume(stream) {
    const current = stream[Symbol.asyncIterator]()
    iterator = current
    iteratorClosed = false
    try {
      while (!stopped) {
        const next = await current.next()
        if (next?.done) break
        await dispatch(next?.value)
      }
    } catch (error) {
      if (!stopped) report(error)
    } finally {
      // EOF or a failed event handler invalidates the scheduler's observations.
      // Do not treat an ended stream as an idle host.
      if (!stopped) {
        try { onStreamLost() } catch (error) { report(error) }
      }
      if (stopped && !iteratorClosed) await closeIterator().catch(() => undefined)
      if (iterator === current) iterator = undefined
    }
  }

  async function attach(subscribe) {
    if (disposed) throw new Error("OpenCode 2 event bridge is disposed")
    if (attached) throw new Error("OpenCode 2 event bridge is already attached")
    if (typeof subscribe !== "function") throw new TypeError("OpenCode 2 event bridge requires an event subscribe function")

    if (subscribe.length > 0) {
      registration = await subscribe(callback)
      attached = true
      return registration
    }

    registration = await subscribe()
    const stream = eventStream(registration)
    attached = true
    pump = consume(stream)
    return registration
  }

  async function dispose(reason = "bridge-disposed") {
    if (disposed) return false
    disposed = true
    stopped = true
    await closeIterator().catch(() => undefined)
    await pump?.catch(() => undefined)
    await queue.catch(() => undefined)

    const cleanup = cleanupRegistration(registration)
    registration = undefined
    try {
      if (cleanup) await cleanup()
    } finally {
      // A host unsubscription failure must not keep our per-session scopes alive.
      sessionDirectories.clear()
      disposeManager(reason)
    }
    return true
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
