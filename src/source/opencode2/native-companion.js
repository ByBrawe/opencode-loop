import { createHash } from "node:crypto"
import { lstat, realpath as companionRealpath } from "node:fs/promises"
import { readLoopShardBytes, assertStatePathSafe } from "../core/state.js"
import path from "node:path"

// Read-only interoperation with Goal's session-sharded store. An unreadable or
// unsafe live shard is not permission to take over autonomous continuation.
// Bound peer queries even on a host that does not honor AbortSignal.
// Timeout means unknown ownership, never permission to start another turn.
async function readCompanionWithDeadline(request) {
  const controller = new AbortController()
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Companion ownership query timed out"))
      controller.abort()
    }, 3000)
  })
  try { return await Promise.race([Promise.resolve().then(() => request(controller.signal)), deadline]) }
  finally { clearTimeout(timer) }
}

export async function nativeGoalReservesSession(directory, sessionID) {
  try { return await readCompanionWithDeadline(() => readGoalShardReservation(directory, sessionID)); }
  catch { return true; }
}

async function readGoalShardReservation(directory, sessionID) {
  const shard = createHash("sha256").update(sessionID).digest("hex").slice(0, 32)
  const root = path.resolve(directory)
  const parts = [".opencode", "goals", `${shard}.json`]
  try {
    // Use the canonical workspace root, allowing the caller's own root
    // alias, but never a symlink inside the peer's private storage path.
    const rootReal = await companionRealpath(root)
    let file = rootReal
    const rootInfo = await lstat(rootReal)
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) return true
    const observed = [{file:rootReal,info:rootInfo,directory:true}]
    const stable = async () => {
      if (path.relative(rootReal,await companionRealpath(root)) !== "") return false
      for (const entry of observed) {
        const live = await lstat(entry.file)
        if (live.isSymbolicLink() || live.dev !== entry.info.dev || live.ino !== entry.info.ino ||
            (entry.directory ? !live.isDirectory() : !live.isFile() ||
              live.size !== entry.info.size || live.mtimeMs !== entry.info.mtimeMs || live.ctimeMs !== entry.info.ctimeMs)) return false
      }
      return true
    }
    for (const [index, part] of parts.entries()) {
      file = path.join(file, part)
      let info
      try { info = await lstat(file) }
      catch (error) {
        // Absence under unchanged, observed ancestors can release the
        // reservation. An absent workspace or a changing ancestor cannot.
        if (error?.code !== "ENOENT" || !await stable()) return true
        try { await lstat(file); return true }
        catch (missing) { return missing?.code !== "ENOENT" }
      }
      const directory = index < 2
      if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.size > 16*1024*1024)) return true
      observed.push({file,info,directory})
    }
    const bytes = await readLoopShardBytes(file,16*1024*1024)
    await assertStatePathSafe(rootReal,file)
    if (!await stable()) return true
    const goal = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))
    if (goal?.schemaVersion !== 1 || goal?.sessionID !== sessionID || (typeof goal?.id !== "string" || !goal.id.trim())) return true
    return !["completed", "cleared"].includes(goal.status)
  } catch {
    // Any failure after observing the shard is unknown ownership.
    return true
  }
}

// This is OpenCode's BUILT-IN Goal contract, not ByBrawe Goal's filesystem
// contract. Cross-plugin storage is private. Use the public, read-only RPC.
export const nativeGoalRPC = Object.freeze({
  id: "opencode.goal",
  methods: {
    get: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: { anyOf: [{ type: "null" }, { type: "object" }] },
    },
  },
  events: {},
})

function expectsBuiltInGoal(version) {
  const match = String(version || "").match(/(?:^|[^0-9])(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/)
  if (!match) return false
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3])
  return major > 2 || (major === 2 && (minor > 2 || (minor === 2 && patch >= 1)))
}

// OpenCode 2.4+ may report a partial plugin inventory during activation.
// An absent entry is not definitive evidence that a plugin is disabled.
function usesAsyncPluginCatalog(version) {
  const match = String(version || "").match(/(?:^|[^0-9])(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/)
  if (!match) return false
  const major = Number(match[1]), minor = Number(match[2])
  return major > 2 || (major === 2 && minor >= 4)
}

export async function nativeOpenCodeGoalReservesSession(ctx, sessionID) {
  // OpenCode <2.2.1 has no built-in Goal and some older hosts return generic
  // RPC errors rather than rpc.unavailable. Never block a healthy older Loop.
  const version = String(ctx?.app?.version || "")
  const known = /(?:^|[^0-9])[0-9]+\.[0-9]+\.[0-9]+(?:$|[^0-9])/.test(version)
  if (known && !expectsBuiltInGoal(version)) return false
  // A newer host with missing/uncertain RPC is not proof of no owner.
  if (typeof ctx?.rpc !== "function") return true
  try {
    const goal = await readCompanionWithDeadline(signal => ctx.rpc(nativeGoalRPC).get({ sessionID }, { signal }))
    if (goal === null) return false
    if (!goal || typeof goal !== "object" || Array.isArray(goal) ||
        (goal.sessionID !== undefined && goal.sessionID !== sessionID)) return true
    // Active/paused/unknown states reserve the session. A bare "complete"
    // flag is not sufficient: require the public Goal.State shape used by
    // OpenCode 2.2.1 through 2.4.4 before releasing ownership.
    if (goal.status !== "complete") return true
    return !(typeof goal.id === "string" && goal.id.trim() &&
      typeof goal.objective === "string" && goal.objective.trim() &&
      typeof goal.boot === "string" && goal.boot.trim() &&
      Number.isSafeInteger(goal.rounds) && goal.rounds >= 0 &&
      Number.isSafeInteger(goal.maxRounds) && goal.maxRounds > 0 &&
      Number.isFinite(goal.updatedAt) && goal.updatedAt >= 0 && goal.updatedAt <= 8.64e15 &&
      (goal.reason === undefined || typeof goal.reason === "string") &&
      (goal.stalls === undefined || (Number.isSafeInteger(goal.stalls) && goal.stalls >= 0)))
  } catch (error) {
    const type = error?.type || error?.data?.type || error?.error?.type
    if (type !== "rpc.unavailable") return true
    // In 2.4+ the inventory can be incomplete. Retain the reservation until
    // a successful RPC reports no Goal or completion; do not race startup.
    if (!known || usesAsyncPluginCatalog(version)) return true
    // On older hosts, the host may intentionally disable its built-in Goal. In that case
    // the RPC is absent, and Loop is allowed to run normally.
    if (typeof ctx?.plugin?.list !== "function") return expectsBuiltInGoal(ctx?.app?.version)
    try {
      const response = await readCompanionWithDeadline(() => ctx.plugin.list())
      const plugins = Array.isArray(response) ? response : response?.data
      if (response?.error || response?.data?.error || !Array.isArray(plugins) ||
        plugins.some(plugin => !plugin || typeof plugin !== "object" || Array.isArray(plugin) ||
          (typeof plugin.id !== "string" && typeof plugin.source?.target !== "string"))) return true
      return plugins.some((plugin) => plugin?.id === "opencode.goal")
    } catch {
      return true
    }
  }
}

export async function byBraweGoalPluginInstalled(ctx) {
  // A partial 2.4+ inventory cannot prove the separate Goal is uninstalled.
  // Keep the filesystem reservation if a live shard exists. Older hosts
  // retain their inventory-based orphan cleanup behavior.
  if (!/(?:^|[^0-9])[0-9]+\.[0-9]+\.[0-9]+(?:$|[^0-9])/.test(String(ctx?.app?.version || "")) || usesAsyncPluginCatalog(ctx?.app?.version)) return true
  if (typeof ctx?.plugin?.list !== "function") return true
  try {
    const response = await readCompanionWithDeadline(() => ctx.plugin.list())
    const plugins = Array.isArray(response) ? response : response?.data
    if (response?.error || response?.data?.error || !Array.isArray(plugins) ||
        plugins.some(plugin => !plugin || typeof plugin !== "object" || Array.isArray(plugin) ||
          (typeof plugin.id !== "string" && typeof plugin.source?.target !== "string"))) return true
    return plugins.some((plugin) =>
      plugin?.id === "@bybrawe/opencode-goal" ||
      plugin?.source?.target === "@bybrawe/opencode-goal" ||
      String(plugin?.source?.target || "").startsWith("@bybrawe/opencode-goal@"))
  } catch {
    // An unreadable inventory is not proof of a clean removal.
    return true
  }
}
