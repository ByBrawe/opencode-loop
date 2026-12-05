import { constants as stateFsConstants } from "node:fs";
import { promises as fs } from "node:fs"
import { randomUUID as stateLockRandomUUID, createHash as goalLeaseHash } from "node:crypto"
import path from "node:path"
import { safeID } from "./args.js"

const STATE_DIR = ".opencode/opencode-loop"
const STATE_IGNORE_FILE = ".gitignore"
const STATE_IGNORE_CONTENT = "# OpenCode Loop runtime state and logs; do not commit this directory.\n*\n"
const STATE_BASELINE = Symbol("opencode-loop-state-baseline")
const stateWriteLocks = new Map()

export function stateDir(directory) { return path.join(directory, STATE_DIR) }
function statePath(directory, sessionID) { return path.join(stateDir(directory), `${safeID(sessionID)}.json`) }
export async function ensureDir(directory) { await fs.mkdir(directory, { recursive: true }) }

// Keep runtime state and logs out of the project repository. The ignore file is
// created only when it is missing and is never overwritten, so a user-owned or
// customized .gitignore survives updates.
export async function ensureStateDir(directory) {
  const target = stateDir(directory)
  await assertStatePathSafe(directory, target)
  await ensureDir(target)
  await assertStatePathSafe(directory, target)
  try { await fs.writeFile(path.join(target, STATE_IGNORE_FILE), STATE_IGNORE_CONTENT, { flag: "wx" }) }
  catch (error) { if (error?.code !== "EEXIST") throw error }
  return target
}

export async function pathExists(filePath) { try { await fs.access(filePath); return true } catch { return false } }

const STATE_PROCESS_LOCK_TIMEOUT_MS = 5_000
const STATE_PROCESS_LOCK_POLL_MS = 20

function stateLockError(kind, detail) {
  const error = new Error(`OpenCode Loop state lock ${kind}: ${detail}`)
  error.code = "OPENCODE_LOOP_STATE_LOCK"
  return error
}

export async function assertStatePathSafe(directory, target) {
  const root = path.resolve(directory)
  const relative = path.relative(root, path.resolve(target))
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw stateLockError("unsafe_path", `path escapes project: ${target}`)
  }
  let current = root
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    let info
    try { info = await fs.lstat(current) }
    catch (error) {
      if (error?.code === "ENOENT") return
      throw error
    }
    if (info.isSymbolicLink()) throw stateLockError("unsafe_path", `symbolic link or junction: ${current}`)
  }
}

function stateProcessLockOwner(prefix = "loop-lock") {
  const token = stateLockRandomUUID()
  return {
    schemaVersion: 1, pid: process.pid, token, acquiredAt: Date.now(),
    candidateName: `.${prefix}-${process.pid}-${token}.json`,
  }
}

function stateProcessLockOwnerValid(owner, goalPeer = false) {
  const prefixes=goalPeer?["lock-owner","cleanup-owner"]:["loop-lock"];
  return owner?.schemaVersion === 1
    && Number.isSafeInteger(owner.pid) && owner.pid > 0 && owner.pid <= 2147483647
    && typeof owner.token === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner.token)
    && Number.isFinite(owner.acquiredAt) && owner.acquiredAt > 0 && owner.acquiredAt <= 8.64e15
    && prefixes.some(prefix=>owner.candidateName===`.${prefix}-${owner.pid}-${owner.token}.json`)
    && path.basename(owner.candidateName) === owner.candidateName
}

async function readStateProcessOwner(file, goalPeer = false) {
  let raw
  for (let attempt = 0; ; attempt++) {
    try {
      const info=await fs.lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size>4096) throw stateLockError("invalid_owner",`invalid lock file at ${file}`);
      raw = await fs.readFile(file, "utf8");
      if (Buffer.byteLength(raw,"utf8")>4096) throw stateLockError("invalid_owner",`oversized lock metadata at ${file}`);
      break;
    }
    catch (error) {
      if (error?.code === "ENOENT") return null
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error?.code) || attempt >= 5) throw error
      await delay(10 * (attempt + 1))
    }
  }
  // An exclusive-file fallback publishes an empty lock briefly before
  // writing its owner. Allow a bounded read retry; stale empty locks still
  // fail closed rather than being taken over.
  if (raw.length === 0) {
    for (let attempt = 0; attempt < 8 && raw.length === 0; attempt++) {
      await delay(10 * (attempt + 1))
      try {
        const info=await fs.lstat(file);
        if (!info.isFile() || info.isSymbolicLink() || info.size>4096) throw stateLockError("invalid_owner",`invalid lock file at ${file}`);
        raw=await fs.readFile(file,"utf8");
        if (Buffer.byteLength(raw,"utf8")>4096) throw stateLockError("invalid_owner",`oversized lock metadata at ${file}`);
      }
      catch (error) {
        if (error?.code === "ENOENT") return null
        throw error
      }
    }
  }
  let owner
  try { owner = JSON.parse(raw) }
  catch { throw stateLockError("invalid_owner", `corrupt lock metadata at ${file}`) }
  if (!stateProcessLockOwnerValid(owner, goalPeer)) throw stateLockError("invalid_owner", `invalid lock metadata at ${file}`)
  return owner
}

function stateProcessAlive(pid) {
  if (pid === process.pid) return true
  try { process.kill(pid, 0); return true }
  catch (error) { return error?.code !== "ESRCH" }
}

async function removeStateProcessFile(file) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(file, { force: true }); return }
    catch (error) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error?.code) || attempt >= 5) throw error
      await delay(10 * (attempt + 1))
    }
  }
}

// Keep atomic hard links on capable volumes. FAT/exFAT and some remote volumes
// reject them, so fall back to exclusive creation (O_EXCL) without overwriting
// any existing live lock or stale-owner cleanup election.
async function claimStateProcessLock(candidate, canonical) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.link(candidate, canonical); return true }
    catch (error) {
      if (error?.code === "EEXIST") return false
      if (["EISDIR", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EACCES"].includes(error?.code)) {
        const contents = await fs.readFile(candidate)
        let handle
        try { handle = await fs.open(canonical, "wx", 0o600) }
        catch (failure) {
          if (failure?.code === "EEXIST") return false
          throw failure
        }
        try { await handle.writeFile(contents) }
        catch (failure) {
          await handle.close().catch(() => {})
          await removeStateProcessFile(canonical).catch(() => {})
          throw failure
        }
        await handle.close()
        return true
      }
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error?.code) || attempt >= 5) throw error
      await delay(10 * (attempt + 1))
    }
  }
}

async function createStateLockCandidate(directory, owner, lockRoot = stateDir(directory)) {
  const candidate = path.join(lockRoot, owner.candidateName)
  await assertStatePathSafe(directory, candidate)
  await fs.writeFile(candidate, `${JSON.stringify(owner)}\n`, { flag: "wx", mode: 0o600 })
  return candidate
}

// A cleanup-election hard link prevents two processes from deleting a newer
// lock while reclaiming a dead owner. Never reclaim a live or corrupt owner.
async function recoverDeadStateProcessLock(directory, canonical, stale, depth = 0, goalPeer = false, lockRoot = stateDir(directory)) {
  const cleanupFile = `${canonical}.cleanup`
  const cleanupOwner = stateProcessLockOwner(goalPeer ? "cleanup-owner" : "loop-lock")
  const cleanupCandidate = await createStateLockCandidate(directory, cleanupOwner, lockRoot)
  let elected = false
  try {
    await assertStatePathSafe(directory, cleanupFile)
    elected = await claimStateProcessLock(cleanupCandidate, cleanupFile)
    if (!elected) {
      // The previous cleanup winner may itself have crashed. Reclaim that
      // dead election through another hard-linked, owner-verified election.
      // Never blindly unlink the election path: a live winner may replace it.
      const existing = await readStateProcessOwner(cleanupFile,goalPeer)
      if (existing && !stateProcessAlive(existing.pid)) {
        if (depth >= 6) throw stateLockError("recovery_depth", `too many orphaned cleanup elections for ${canonical}`)
        await recoverDeadStateProcessLock(directory, cleanupFile, existing, depth + 1, goalPeer, lockRoot)
      }
      return false
    }
    const current = await readStateProcessOwner(canonical,goalPeer)
    if (!current || current.token !== stale.token || current.pid !== stale.pid || stateProcessAlive(current.pid)) return false
    await assertStatePathSafe(directory, canonical)
    await removeStateProcessFile(canonical)
    const staleCandidate = path.join(lockRoot, current.candidateName)
    await assertStatePathSafe(directory, staleCandidate)
    await removeStateProcessFile(staleCandidate).catch(() => {})
    return true
  } finally {
    if (elected) {
      const current = await readStateProcessOwner(cleanupFile,goalPeer).catch(() => null)
      if (current?.token === cleanupOwner.token) await removeStateProcessFile(cleanupFile)
    }
    await removeStateProcessFile(cleanupCandidate).catch(() => {})
  }
}

async function acquireStateProcessLock(directory, sessionID, goalPeer = false) {
  // Use the exact existing Goal process lease protocol for V2 peer admission.
  // The ordinary Loop shard lock stays independent. Always acquire Goal first
  // and Loop second; Goal never waits for the Loop lock while reading its shard.
  const targetDirectory = goalPeer ? path.join(directory,".opencode","goal-locks") : stateDir(directory)
  await assertStatePathSafe(directory, targetDirectory)
  if (goalPeer) await fs.mkdir(targetDirectory,{recursive:true})
  else await ensureStateDir(directory)
  await assertStatePathSafe(directory, targetDirectory)
  const target = goalPeer ? path.join(targetDirectory,goalLeaseHash("sha256").update(sessionID).digest("hex").slice(0,32)) : statePath(directory, sessionID)
  const canonical = `${target}.lock`
  await assertStatePathSafe(directory, targetDirectory)
  await assertStatePathSafe(directory, canonical)
  const owner = stateProcessLockOwner(goalPeer ? "lock-owner" : "loop-lock")
  const candidate = await createStateLockCandidate(directory, owner, targetDirectory)
  const started = performance.now()
  let acquired = false
  try {
    while (true) {
      await assertStatePathSafe(directory, canonical)
      if (await claimStateProcessLock(candidate, canonical)) {
        acquired = true
        break
      }
      const current = await readStateProcessOwner(canonical,goalPeer)
      if (current && !stateProcessAlive(current.pid)) await recoverDeadStateProcessLock(directory, canonical, current, 0, goalPeer, targetDirectory)
      if (performance.now() - started >= STATE_PROCESS_LOCK_TIMEOUT_MS) {
        throw stateLockError("timeout", `session ${sessionID} remained locked for ${STATE_PROCESS_LOCK_TIMEOUT_MS}ms`)
      }
      await delay(STATE_PROCESS_LOCK_POLL_MS)
    }
    return async () => {
      const current = await readStateProcessOwner(canonical,goalPeer)
      if (current?.token !== owner.token || current.pid !== owner.pid) {
        throw stateLockError("lost", `session ${sessionID} lock ownership changed`)
      }
      await assertStatePathSafe(directory, canonical)
      await removeStateProcessFile(canonical)
      await removeStateProcessFile(candidate)
    }
  } catch (error) {
    if (acquired && (await readStateProcessOwner(canonical,goalPeer).catch(() => null))?.token === owner.token) {
      await removeStateProcessFile(canonical).catch(() => {})
    }
    await removeStateProcessFile(candidate).catch(() => {})
    throw error
  }
}

// Keep the cross-plugin lease only around the durable reservation commit,
// never around host execution, RPC or user-configured pre/postrun commands.
export async function withGoalAdmissionLease(directory,sessionID,fn) {
  const release=await acquireStateProcessLock(directory,sessionID,true)
  try { return await fn() } finally { await release() }
}

function stateLockKey(directory, sessionID) {
  return `${path.resolve(directory)}:${safeID(sessionID)}`
}

async function withStateWriteLock(directory, sessionID, fn) {
  const key = stateLockKey(directory, sessionID)
  const previous = stateWriteLocks.get(key) || Promise.resolve()
  let release
  const current = new Promise((resolve) => { release = resolve })
  const next = previous.catch(() => {}).then(() => current)
  stateWriteLocks.set(key, next)
  await previous.catch(() => {})
  let unlock
  try {
    unlock = await acquireStateProcessLock(directory, sessionID)
    return await fn()
  } finally {
    try { if (unlock) await unlock() }
    finally {
      release()
      if (stateWriteLocks.get(key) === next) stateWriteLocks.delete(key)
    }
  }
}

function assertStoredLoopJobs(jobs) {
  if (!Array.isArray(jobs)) throw new SyntaxError("invalid Loop state schema: jobs must be an array");
  const ids = new Set();
  for (const job of jobs) {
    if (!job || typeof job !== "object" || Array.isArray(job) ||
        typeof job.id !== "string" || !job.id.trim() || ids.has(job.id)) {
      throw new SyntaxError("invalid or duplicate Loop job identity");
    }
    ids.add(job.id);
    if (job.v2Run != null && (typeof job.v2Run !== "object" || Array.isArray(job.v2Run) ||
        typeof job.v2Run.id !== "string" || !job.v2Run.id.trim())) {
      throw new SyntaxError("invalid Loop admission identity");
    }
  }
  return jobs;
}

// Match the companion Goal reservation reader's existing 8 MB boundary.
// Do not read unbounded data, follow an unexpected file identity, or repair
// invalid UTF-8 by silently replacing bytes.
const MAX_LOOP_SHARD_BYTES = 8_000_000;
export async function readLoopShardBytes(file, maximum=MAX_LOOP_SHARD_BYTES) {
  const before=await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size>maximum) {
    throw stateLockError("invalid_shard","not a bounded regular state file: "+file);
  }
  let handle;
  const same=info=>info.isFile()&&!info.isSymbolicLink()&&before.dev===info.dev&&before.ino===info.ino&&
    before.size===info.size&&before.mtimeMs===info.mtimeMs&&before.ctimeMs===info.ctimeMs;
  try {
    const flags=stateFsConstants.O_RDONLY | (process.platform==="win32" ? 0 : (stateFsConstants.O_NONBLOCK||0)|(stateFsConstants.O_NOFOLLOW||0));
    handle=await fs.open(file,flags);
    if(!same(await handle.stat()))throw stateLockError("invalid_shard","state file changed during open: "+file);
    const chunks=[];
    let offset=0;
    while (offset<=before.size) {
      const chunk=Buffer.allocUnsafe(Math.min(65536,before.size+1-offset));
      const {bytesRead}=await handle.read(chunk,0,chunk.length,offset);
      if (!bytesRead) break;
      chunks.push(chunk.subarray(0,bytesRead));
      offset+=bytesRead;
    }
    if(offset!==before.size||!same(await handle.stat())||!same(await fs.lstat(file))) {
      throw stateLockError("invalid_shard","state file changed during read: "+file);
    }
    return Buffer.concat(chunks,offset);
  } catch(error) {
    // Disappearance after observation is not an initially absent shard.
    if(error?.code==="ENOENT")throw stateLockError("invalid_shard","state file disappeared during read: "+file);
    throw error;
  } finally { if(handle)await handle.close(); }
}

async function readStateFile(directory, sessionID, { backupCorrupt = true } = {}) {
  const target = statePath(directory, sessionID);
  await assertStatePathSafe(directory, target);
  let invalidBytes;
  const attempts = 5;
  for (let attempt=0;attempt<attempts;attempt++) {
    let bytes;
    try {
      bytes=await readLoopShardBytes(target);
      let decoded;
      try { decoded=new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
      catch { throw new SyntaxError("invalid Loop state UTF-8"); }
      const parsed=JSON.parse(decoded);
      if (!parsed || typeof parsed!=="object" || !Array.isArray(parsed.jobs)) {
        throw new SyntaxError("invalid Loop state schema: jobs must be an array");
      }
      return {version:4,jobs:assertStoredLoopJobs(parsed.jobs)};
    } catch (error) {
      if (error?.code==="ENOENT") return {version:4,jobs:[]};
      invalidBytes=error instanceof SyntaxError?bytes:undefined;
      const transient=error instanceof SyntaxError || isRetriableStateWriteError(error);
      if (!transient || attempt===attempts-1) break;
      await delay(25*(attempt+1));
    }
  }
  // Preserve exactly the invalid bytes once per distinct content. A scheduler
  // repeatedly observing the same corrupt shard cannot fill the disk with copies.
  // Unreadable, oversized or non-regular files are left untouched.
  if (backupCorrupt && invalidBytes) {
    try {
      await ensureStateDir(directory);
      const digest=goalLeaseHash("sha256").update(invalidBytes).digest("hex");
      const backup=target+".corrupt-"+digest;
      await assertStatePathSafe(directory,backup);
      await fs.writeFile(backup,invalidBytes,{flag:"wx",mode:0o600});
    } catch {}
  }
  throw new Error(`OpenCode Loop state at ${target} could not be read; refusing to replace persisted jobs.`);
}

// Cosmetic dashboard/read-only monitoring only: never generate backups,
// create state, acquire locks, or attach a mutation baseline.
export async function peekState(directory, sessionID) {
  return readStateFile(directory, sessionID, { backupCorrupt: false })
}

export async function readState(directory, sessionID) {
  const state = await readStateFile(directory, sessionID)
  Object.defineProperty(state, STATE_BASELINE, {
    value: structuredClone(state.jobs || []),
    enumerable: false,
    configurable: false,
    writable: true,
  })
  return state
}

function isRetriableStateWriteError(error) {
  const code = error?.code
  return code === "EPERM" || code === "EACCES" || code === "EBUSY" || code === "EEXIST" || code === "EAGAIN"
}

async function delay(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

// Retry temporary destination locks, but preserve the previous state if
// the filesystem does not permit a same-directory atomic replacement.
async function writeFileAtomically(target, contents, options = {}) {
  const encoding = options.encoding || "utf8";
  const requested = Number(options.attempts);
  const attempts = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 20) : 8;
  // Keep the staging file on the same filesystem as the live shard. Never
  // truncate a reservation file in response to EXDEV or Windows locks.
  const temp = path.join(path.dirname(target), `.loop-write-${process.pid}-${stateLockRandomUUID()}.tmp`);
  let handle;
  let created = false;
  try {
    handle = await fs.open(temp, "wx", 0o600);
    created = true;
    await handle.writeFile(contents, { encoding });
    await handle.sync();
    await handle.close();
    handle = undefined;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        await fs.rename(temp, target);
        // Rename already committed; directory fsync is best-effort only.
        if (process.platform!=="win32") {
          try { const dir=await fs.open(path.dirname(target),"r"); try { await dir.sync(); } finally { await dir.close(); } } catch {}
        }
        return;
      } catch (error) {
        if (!isRetriableStateWriteError(error) || attempt === attempts - 1) throw error;
        await delay(Math.min(200, 25 * (attempt + 1)));
      }
    }
  } finally {
    if (handle) await handle.close().catch(() => {});
    if (created) await fs.rm(temp, { force: true }).catch(() => {});
  }
}

function stateValuesEqual(left, right) {
  if (Object.is(left, right)) return true
  try { return JSON.stringify(left) === JSON.stringify(right) } catch { return false }
}

function mergeStateJob(baseJob, intendedJob, currentJob) {
  const merged = structuredClone(currentJob || {})
  const keys = new Set([
    ...Object.keys(baseJob || {}),
    ...Object.keys(intendedJob || {}),
  ])
  for (const key of keys) {
    const baseHas = Object.prototype.hasOwnProperty.call(baseJob || {}, key)
    const intendedHas = Object.prototype.hasOwnProperty.call(intendedJob || {}, key)
    const currentHas = Object.prototype.hasOwnProperty.call(currentJob || {}, key)
    const intendedChanged = baseHas !== intendedHas || !stateValuesEqual(baseJob?.[key], intendedJob?.[key])
    if (!intendedChanged) continue
    const currentChanged = baseHas !== currentHas || !stateValuesEqual(baseJob?.[key], currentJob?.[key])
    const sameResult = intendedHas === currentHas && stateValuesEqual(intendedJob?.[key], currentJob?.[key])
    // First committed writer wins a true same-field conflict. A stale snapshot
    // can still apply changes to unrelated fields without erasing newer state.
    if (currentChanged && !sameResult) continue
    if (intendedHas) merged[key] = structuredClone(intendedJob[key])
    else delete merged[key]
  }
  return merged
}

function mergeStateJobs(baseJobs, intendedJobs, currentJobs) {
  const byID = (jobs) => new Map((jobs || []).filter((job) => job?.id).map((job) => [job.id, job]))
  const base = byID(baseJobs)
  const intended = byID(intendedJobs)
  const current = byID(currentJobs)
  const merged = []

  for (const currentJob of currentJobs || []) {
    const id = currentJob?.id
    if (!id || !base.has(id)) {
      merged.push(structuredClone(currentJob))
      continue
    }
    const baseJob = base.get(id)
    const intendedJob = intended.get(id)
    if (!intendedJob) {
      // A deletion based on an old snapshot must not erase a job that changed
      // after that snapshot was read.
      if (!stateValuesEqual(baseJob, currentJob)) merged.push(structuredClone(currentJob))
      continue
    }
    merged.push(mergeStateJob(baseJob, intendedJob, currentJob))
  }

  for (const intendedJob of intendedJobs || []) {
    const id = intendedJob?.id
    if (!id || base.has(id) || current.has(id)) continue
    merged.push(structuredClone(intendedJob))
  }
  return merged
}

export async function writeState(directory, sessionID, state, { admission, expectedReservation, expectedJobs, replaceName, newJobID } = {}) {
  return withStateWriteLock(directory, sessionID, async () => {
    const target = statePath(directory, sessionID)
    await assertStatePathSafe(directory, target)
    const current = await readStateFile(directory, sessionID)
    const baseline = state?.[STATE_BASELINE]
    // User commands use a precise compare-and-swap, rather than reporting
    // success when a merge silently ignores a conflicting field change.
    if (expectedJobs !== undefined || replaceName !== undefined || newJobID !== undefined) {
      if (!Array.isArray(baseline)) return false;
      for (const id of expectedJobs || []) {
        const before=baseline.find(job=>job.id===id);
        const live=current.jobs.find(job=>job.id===id);
        if (!before || !live || !stateValuesEqual(before,live)) return false;
      }
      if (replaceName !== undefined) {
        const named=rows=>rows.filter(job=>(job.name||"default")===replaceName);
        if (!stateValuesEqual(named(baseline),named(current.jobs)) ||
            named(current.jobs).some(job=>job.v2Run)) return false;
      }
      if (newJobID!==undefined && (baseline.some(job=>job.id===newJobID) ||
          current.jobs.some(job=>job.id===newJobID))) return false;
    }
    // The preflight checkpoint is a compare-and-swap on this reserved job.
    // Never persist preparation results over a concurrent pause/edit/stop.
    if (expectedReservation) {
      const before = baseline?.filter(job => job?.id === expectedReservation.jobID) || [];
      const live = current.jobs.filter(job => job?.id === expectedReservation.jobID);
      if (before.length !== 1 || live.length !== 1 ||
          live[0].v2Run?.id !== expectedReservation.runID ||
          !stateValuesEqual(before[0], live[0])) return false;
    }
    if (admission) {
      // Claim the durable session reservation inside the existing process lock.
      // Ordinary merge semantics alone can silently discard a competing marker.
      const matches = (rows) => (rows || []).filter(job => job?.id === admission.jobID)
      const before = matches(baseline), live = matches(current.jobs), intended = matches(state.jobs)
      if (!Array.isArray(baseline) || before.length !== 1 || live.length !== 1 || intended.length !== 1
        || (current.jobs || []).some(job => job?.v2Run)
        || !stateValuesEqual(before[0], live[0])
        || intended[0].v2Run?.id !== admission.runID) return false
    }
    let jobs = structuredClone(state.jobs || [])
    if (Array.isArray(baseline)) {
      jobs = mergeStateJobs(baseline, jobs, current.jobs || [])
    }
    if (admission && (jobs.filter(job => job?.v2Run).length !== 1 ||
      !jobs.some(job => job?.id === admission.jobID && job.v2Run?.id === admission.runID))) return false
    assertStoredLoopJobs(jobs);
    const payload = JSON.stringify({ version: 4, jobs }, null, 2)
    if (Buffer.byteLength(payload,"utf8")>MAX_LOOP_SHARD_BYTES) throw new Error("Loop state exceeds 8 MB; existing state was not replaced.");
    await writeFileAtomically(target, payload)
    // A failed disk write must not advance the in-memory snapshot baseline.
    state.jobs = structuredClone(jobs)
    if (Array.isArray(baseline)) state[STATE_BASELINE] = structuredClone(jobs)
    return true
  })
}

export async function removeState(directory, sessionID) {
  await withStateWriteLock(directory, sessionID, async () => {
    const target = statePath(directory, sessionID)
    await assertStatePathSafe(directory, target)
    try { await fs.unlink(target) }
    catch (error) { if (error?.code !== "ENOENT") throw error }
  })
}

