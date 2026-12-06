import { parseOpenCode2LoopCommandText } from "./commands.js"

function record(value) {
  return value && typeof value === "object" ? value : undefined
}

function text(value) {
  return typeof value === "string" && value.trim() ? value : undefined
}

function directoryFrom(raw) {
  return text(record(raw?.location)?.directory)
}

function sessionIDFrom(raw) {
  const data = record(raw?.data)
  return text(data?.sessionID)
}

// Native structured terminal errors outrank generic retry wording.
// Retain only a fixed, non-sensitive category; never copy a provider body
// or credential-bearing error string into the Loop status/log for this gate.
function nativeExecutionRetryBlock(error) {
  const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : undefined
  const outer = object(error)
  const nested = object(outer?.error)
  const nodes = [outer, object(outer?.data), nested, object(nested?.data)]
  const tags = nodes.flatMap(item => [item?.type, item?.name, item?.code, item?._tag])
    .filter(value => typeof value === "string").map(value => value.trim().toLowerCase())
  const statuses = nodes.flatMap(item => [item?.status, item?.statusCode])
    .filter(value => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599)
  const message = [typeof error === "string" ? error : "", ...nodes.map(item => item?.message)]
    .filter(value => typeof value === "string").join(" ")
  const has = set => tags.some(tag => set.includes(tag))
  if (statuses.some(status => status === 401 || status === 403) ||
      has(["provider.auth", "providerautherror", "authentication", "authenticationerror", "unauthorized", "forbidden", "invalid_api_key"]) ||
      /\b(?:HTTP\s*(?:status\s*)?[:=]?\s*(?:401|403)|unauthori[sz]ed|forbidden|invalid API key|authentication (?:failed|required|expired|error)|(?:expired|revoked|invalid|missing) (?:API )?(?:credentials?|access tokens?)|(?:credentials?|access tokens?) (?:expired|revoked|invalid))\b/i.test(message)) return "authentication"
  if (has(["permission.rejected", "permission.denied", "permissiondeniederror"]) ||
      /\b(?:permission (?:denied|rejected|revoked)|access denied)\b/i.test(message)) return "permission"
  if (statuses.includes(402) ||
      has(["provider.quota", "provider.free-limit", "provider.budget-limit", "provider.model-budget-limit",
        "provider.go-limit", "provider.chatgpt-limit", "provider.chatgpt-workspace-limit", "insufficient_quota", "quotaexceeded"]) ||
      /\b(?:insufficient[_ ]quota|quota exceeded|(?:usage|spend|budget) limit reached|payment required)\b/i.test(message)) return "usage-limit"
  if (has(["provider.invalid-request", "provider.unsupported-operation", "provider.no-route",
        "provider.content-filter", "provider.invalid-output", "provider.unknown"]) ||
      statuses.some(status => status >= 400 && status < 500 && ![408, 425, 429].includes(status)) ||
      nodes.some(item => item?.isRetryable === false)) return "permanent-provider-error"
  return undefined
}

// Match the native StructuredError retryAfterMs field. A delay beyond
// the supported window, or a malformed delay, is a review stop rather
// than permission to replay earlier than the provider requested.
function nativeExecutionRetryDelay(error) {
  const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : undefined
  const outer = object(error)
  const nested = object(outer?.error)
  const values = [outer?.retryAfterMs, object(outer?.data)?.retryAfterMs, nested?.retryAfterMs, object(nested?.data)?.retryAfterMs]
    .filter(value => value !== undefined)
  if (values.some(value => typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 900000)) return null
  return Math.max(0, ...values)
}

export function normalizeOpenCode2NativeEvent(raw) {
  const type = text(raw?.type)
  if (!type) return undefined

  const data = record(raw?.data) || {}
  const directory = directoryFrom(raw)
  const sessionID = sessionIDFrom(raw)

  if (type === "session.inbox.enqueued") {
    const item = record(data.item)
    const payload = record(item?.payload)
    const parsed = item?.type === "user" ? parseOpenCode2LoopCommandText(payload?.text) : undefined
    if (!sessionID || !parsed) return undefined
    return Object.freeze({
      kind: "command",
      action: "executed",
      sessionID,
      directory,
      name: parsed.name,
      arguments: parsed.arguments,
    })
  }

  if (type === "session.status") {
    const status = text(record(data.status)?.type)
    if (!sessionID || !status) return undefined
    return Object.freeze({ kind: "session", action: "status", sessionID, directory, status })
  }

  if (type === "session.idle") {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "session", action: "idle", sessionID, directory })
  }

  if (type === "session.execution.started") {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "session", action: "status", sessionID, directory, status: "busy" })
  }

  if (type === "session.execution.succeeded") {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "session", action: "idle", sessionID, directory })
  }

  if (type === "session.inbox.delivered" || type === "session.inbox.cancelled") {
    if (!sessionID || !text(data.inboxID)) return undefined
    return Object.freeze({ kind: "inbox", action: type.endsWith("delivered") ? "delivered" : "cancelled", nativeInboxEvent: true, sessionID, directory, inboxID: data.inboxID })
  }
  if (["session.compaction.started", "session.compaction.ended", "session.compaction.failed"].includes(type)) {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "compaction", action: type.split(".").at(-1), sessionID, directory, reason: text(data.reason), inputID: text(data.inputID), error: text(record(data.error)?.message) })
  }
  if (["session.execution.failed", "session.execution.interrupted"].includes(type)) {
    if (!sessionID) return undefined
    const failure = type === "session.execution.failed"
    const retryDelayMs = failure ? nativeExecutionRetryDelay(data.error) : 0
    const retryBlocked = failure ? nativeExecutionRetryBlock(data.error) || (retryDelayMs === null ? "retry-delay-unverified" : undefined) : undefined
    return Object.freeze({ kind: "session", action: "error", sessionID, directory, reason: type, ...(retryBlocked ? {retryBlocked} : retryDelayMs > 0 ? {retryDelayMs} : {}) })
  }
  if (["session.shell.started", "session.shell.ended"].includes(type)) {
    if (!sessionID) return undefined
    const shell = record(data.shell) || {}
    return Object.freeze({ kind: "shell", action: type.endsWith("started") ? "started" : "ended", sessionID, directory, shellID: shell.id, command: shell.command, code: typeof shell.exit === "number" ? shell.exit : -1, status: shell.status, metadata: shell.metadata })
  }

  if (type === "location.shutdown") return Object.freeze({ kind: "server", action: "disposed", directory })

  if (type === "session.created") {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "session", action: "created", sessionID, directory: directory || text(record(data.location)?.directory) })
  }

  if (type === "session.deleted") {
    if (!sessionID) return undefined
    return Object.freeze({ kind: "session", action: "deleted", sessionID, directory })
  }

  return undefined
}
