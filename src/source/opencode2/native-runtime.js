import { hostname as loopOwnerHostname } from "node:os";
import { randomUUID } from "node:crypto"
import path from "node:path"
import { nativeGoalReservesSession } from "./native-companion.js"
import { parseLoopArgs, splitFirst } from "../core/args.js"
import { actionKind, matchJob, presetDefaults, applyTestfixPreset } from "../core/jobs.js"
import { normalizeLoopScheduleArgs } from "../core/schedule-syntax.js"
import { OPENCODE_LOOP_V2_PRESET_NAMES } from "./commands.js"
import { readState, writeState, peekState, withGoalAdmissionLease } from "../core/state.js"
import { appendLoopLog } from "../core/process.js"
import { formatOpenCode2LoopStatus } from "./status.js"
import { createNativeJobPolicy } from "./native-policy.js"

const PREFIX = "AUTONOMOUS OPENCODE LOOP ITERATION. Continue the configured task now. Do not explain the /loop command. Work directly on the configured task."
const result = (detail = {}) => ({ handled: true, dispatched: false, ...detail })
const id = () => `msg_loop_${randomUUID().replaceAll("-", "")}`

// This runtime uses native durable inbox admission. It never calls session.abort.
// Admission timeout only bounds the caller's wait. A late host response
// is never evidence that the durable reservation may be reused.
async function awaitNativeLoopAdmission(request, timeoutMs = 30000) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Native admission response timed out; inspect the retained reservation")), timeoutMs);
    });
    return await Promise.race([Promise.resolve().then(request), deadline]);
  } finally { clearTimeout(timer); }
}

export async function sendNativeLoopReport(report, request, stillCurrent = () => true) {
  let timer;
  try {
    const response = await Promise.race([
      new Promise((_,reject)=>{ timer=setTimeout(()=>reject(new Error("Native Loop report delivery timed out; do not automatically resend")),10000); }),
      Promise.resolve().then(()=>{
        if (!stillCurrent()) throw new Error("Loop report session changed before delivery");
        if(typeof report !== "function") throw new Error("Local Loop report channel unavailable; no prompt was sent.");
        return report(request);
      }),
    ]);
    const payload=response?.data??response;
    if(response===false || response?.accepted===false || response?.error ||
       payload===false || payload?.accepted===false || payload?.error) {
      throw new Error("Native Loop report was rejected; use the local panel or inspect state");
    }
  } finally { clearTimeout(timer); }
}

// Ownership checks for durable reservations, extracted as pure functions so
// the stale-admission recovery decision can be regression-tested without a
// live host. Production callers use the defaults; tests inject pid/hostname/kill.
export function isLocalReservationOwner(run, pid = process.pid, hostname = loopOwnerHostname()) {
  return typeof run?.id === "string" && /^msg_loop_[0-9a-f]{32}$/.test(run.id) &&
    run.ownerHost === hostname &&
    Number.isSafeInteger(run.ownerPID) && run.ownerPID > 0 &&
    run.ownerPID <= 2147483647 && run.ownerPID !== pid;
}

export function isReservationOwnerGone(run, pid = process.pid, hostname = loopOwnerHostname(), kill = (target, signal) => process.kill(target, signal)) {
  if (!isLocalReservationOwner(run, pid, hostname)) return false;
  try { kill(run.ownerPID, 0); return false; }
  catch (error) { return error?.code === "ESRCH"; }
}

// A delivered admission whose owning host process is definitively gone can
// never receive its terminal event: the completion was emitted on the dead
// host's event stream and is lost across a restart. Such a reservation is
// stale and may be released. Only same-host, valid-PID, dead-owner runs
// qualify; elapsed time is never ownership evidence.
export function isStaleDeliveredAdmission(run, pid = process.pid, hostname = loopOwnerHostname(), kill) {
  return run?.status === "admitted" && run.delivered === true &&
    isReservationOwnerGone(run, pid, hostname, kill);
}

export function createNativeLoopRuntime(options = {}) {
  if (typeof options.prompt !== "function") throw new TypeError("Native Loop requires prompt()")
  const now = options.now || Date.now
  const setTimer = options.setTimer || setTimeout
  const clearTimer = options.clearTimer || clearTimeout
  const policy = createNativeJobPolicy({ ...options, now })
  const scopes = new Map()
  let disposed = false
  let eventStreamLost = false

  function scopeFor(event) {
    if (disposed) return undefined;
    const sessionID = String(event?.sessionID || "").trim();
    const reported = String(event?.directory || options.directory || "").trim();
    if (!sessionID || !reported || !path.isAbsolute(reported)) return undefined;
    const configured = typeof options.directory === "string" && options.directory.trim() ? options.directory : undefined;
    if (configured && (!path.isAbsolute(configured) || path.relative(path.resolve(configured),path.resolve(reported)) !== "")) return undefined;
    // The same Windows path with different case, separators or a trailing
    // slash must not create a second scheduler for the same native session.
    const directory = path.resolve(configured || reported);
    const canonical = process.platform === "win32" ? directory.toLowerCase() : directory;
    const key = JSON.stringify([canonical,sessionID]);
    if (!scopes.has(key)) scopes.set(key,{key,sessionID,directory,epoch:0,busy:false,queue:Promise.resolve()});
    return scopes.get(key);
  }
  const current = scope => !disposed && !scope.deleted && scopes.get(scope.key)===scope;
  // A failed location observation is not an idle boundary. Invalidate
  // in-flight preparation but retain the exact native admission for review.
  function suspendSession(sessionID) {
    for (const scope of scopes.values()) {
      if (scope.sessionID!==sessionID) continue;
      scope.epoch++;
      scope.busy=true;
      if (scope.active) scope.active.foreground=true;
      clear(scope,"timer");clear(scope,"deadline");clear(scope,"companionTimer");
    }
  }
  const read = (scope) => readState(scope.directory, scope.sessionID)
  const save = (scope, state) => writeState(scope.directory, scope.sessionID, state)
  const report = (error) => { try { options.onError?.(error) } catch {} }
  async function goalReserves(scope) {
    try {
      // A removed third-party Goal must not reserve sessions forever through
      // orphaned .opencode/goals files. Unknown inventories keep the old guard.
      if ((typeof options.dedicatedGoalInstalled !== "function" || await options.dedicatedGoalInstalled()) &&
          await nativeGoalReservesSession(scope.directory, scope.sessionID)) return true
      return typeof options.nativeGoalReservesSession === "function"
        ? Boolean(await options.nativeGoalReservesSession(scope.sessionID))
        : false
    } catch (error) {
      // An uncertain ownership query is not permission to enqueue a turn.
      report(error)
      return true
    }
  }
  function deferForGoal(scope) {
    clear(scope, "timer");
    clear(scope, "companionTimer")
    if (eventStreamLost || !current(scope)) return
    scope.goalRetryDelay = Math.min(30000, Math.max(1000, (scope.goalRetryDelay || 500) * 2))
    const timer = setTimer(() => {
      if (scope.companionTimer !== timer) return;
      delete scope.companionTimer
      return enqueue(scope, () => advance(scope)).catch(report)
    }, scope.goalRetryDelay)
    scope.companionTimer = timer;
    scope.companionTimer?.unref?.()
  }
  function enqueue(scope, task) {
    const pending = scope.queue.catch(() => {}).then(async () => {
      if (!current(scope)) return result({ reason: "disposed" })
      if (typeof options.scopeAllowed === "function" && !await options.scopeAllowed(scope)) {
        suspendSession(scope.sessionID)
        return result({ accepted: false, reason: "session-location-mismatch", error: "Native session location cannot be verified for this project/worktree." })
      }
      return current(scope) ? task() : result({ reason: "disposed" })
    })
    scope.queue = pending.catch(report)
    return pending
  }
  function clear(scope, field) {
    if (scope[field] !== undefined) clearTimer(scope[field])
    delete scope[field]
  }
  function eligible(job) {
    return job.enabled !== false && !job.paused && !(job.maxRuns > 0 && (job.runCount || 0) >= job.maxRuns)
  }
  function dueAt(job) {
    if (job.runNowRequestedAt > 0) return now()
    if (job.resumeOnFailure === true && Number.isFinite(job.retryNotBefore) && job.retryNotBefore > 0) return job.retryNotBefore
    if (job.watchPaths?.length && !job.watchTriggered) return Infinity
    if (job.lastRunAt > 0) return job.lastRunAt + Math.max(0, job.intervalMs || 0)
    return job.immediate === false ? Date.parse(job.createdAt) + Math.max(0, job.intervalMs || 0) : now()
  }
  function blocked(job) {
    const kind = actionKind(job.action, job)
    if (kind === "goal") return ["Use the native @bybrawe/opencode-goal /goal workflow; legacy Loop Goal state is not silently converted."]
    if (!["prompt", "command", "compact", "shell"].includes(kind)) return ["unsupported action kind"]
    if (kind === "command" && (typeof options.command !== "function" || typeof options.wait !== "function")) return ["native command and wait capabilities are required"]
    if ((kind === "compact" || job.compactEveryRuns > 0 || job.compactEveryMs > 0) && typeof options.compact !== "function") return ["native compaction capability is required"]
    if (kind === "shell" && typeof options.shell !== "function") return ["native shell capability is required"]
    if (job.noOverlap === false) return ["Native V2 sessions are serialized; remove --allow-overlap."]
    return []
  }

  async function schedule(scope) {
    clear(scope, "timer")
    if (eventStreamLost || !current(scope) || scope.busy || scope.active || scope.compaction || scope.backgroundPending) return
    const state = await read(scope)
    if (eventStreamLost || !current(scope) || scope.busy || scope.active || scope.compaction || scope.backgroundPending) return
    // Do not interpret a persisted reservation as proof of a crashed owner.
    // Another Loop process may still be admitting or executing it.
    const jobs = state.jobs || [];
    const reservations = jobs.filter(job=>job.v2Run);
    const reserved = reservations.length>0;
    // A lone paused/stopped reservation can still be safely recoverable.
    // Poll only the new, not-yet-started phase, never assume an admitted
    // request timed out merely because no other job is runnable.
    const recoverable = reservations.length===1 && unstartedOwnerCandidate(reservations[0]);
    const runnable = jobs.some(job=>!job.v2Run && eligible(job) && !blocked(job).length);
    if (!runnable && !recoverable) { clear(scope,"companionTimer"); return; }
    if (scope.companionTimer !== undefined) return;
    let delay = reserved && (runnable || recoverable) ? 30000 : Infinity;
    for (const job of reserved ? [] : jobs) {
      if (!eligible(job) || job.v2Run || blocked(job).length) continue
      if (job.watchPaths?.length || job.stopFile || job.until) delay = Math.min(delay, 1000)
      if (job.untilChecklistComplete) delay = Math.min(delay, 5000)
      const due = dueAt(job)
      if (due > now()) delay = Math.min(delay, due - now())
      // A due job may have been skipped while a competing writer owned the
      // session. Schedule a bounded wake rather than stranding overdue work.
      else if (Number.isFinite(due)) delay = Math.min(delay, 250)
      const expiresAt = Date.parse(job.createdAt) + Number(job.maxRuntimeMs)
      if (job.maxRuntimeMs > 0 && Number.isFinite(expiresAt)) delay = Math.min(delay, Math.max(1, expiresAt - now()))
    }
    if (!Number.isFinite(delay)) return
    const timer = setTimer(() => {
      if (scope.timer !== timer) return;
      delete scope.timer
      return enqueue(scope, () => advance(scope)).catch(report)
    }, Math.max(1, Math.min(delay, 2_147_483_647)))
    scope.timer = timer;
    scope.timer?.unref?.()
  }

  async function note(scope, name, detail = {}) {
    await appendLoopLog(scope.directory, `v2-native-${name}`, { sessionID: scope.sessionID, ...detail })
  }

  async function pauseActive(scope, reason, failed = true, stillValid = () => !eventStreamLost && current(scope)) {
    if (!stillValid()) return result({reason:"pause-conflict"});
    clear(scope, "deadline");
    const run = scope.active;
    if (!run) return result({reason:"no-owned-run"});
    const expectedReservation={jobID:run.jobID,runID:run.id};
    for (let attempt=0;attempt<3;attempt++) {
      const state=await read(scope);
      const job=state.jobs.find(entry=>entry.id===run.jobID);
      if (!stillValid() || scope.active!==run || job?.v2Run?.id!==run.id) return result({reason:"pause-conflict"});
      // A late timeout or host error cannot replace an explicit stop/pause
      // or increment the failure counter a second time.
      if (!job.paused && !job.stopRequested) {
        policy.pause(job,reason,failed);
        if (!await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) continue;
      }
      if (!stillValid()) return result({reason:"pause-conflict"});
      await cancelPending(scope,state);
      await note(scope,"paused",{jobID:run.jobID,reason});
      return result({reason});
    }
    await note(scope,"pause-conflict",{jobID:run.jobID,runID:run.id});
    return result({reason:"pause-conflict"});
  }

  // Refund only an admission charged by this run. A concurrent user edit
  // must not be overwritten by either the cancel RPC or its inbox event.
  function refundAdmission(job, run) {
    if (run.kind === "cadence" || job.v2Run.status !== "admitted" ||
        run.admittedAt === undefined || job.lastRunAt !== run.admittedAt ||
        job.runCount !== run.previous.runCount + 1) return;
    job.runCount = run.previous.runCount;
    job.lastRunAt = run.previous.lastRunAt;
    if (run.disabledByAdmission && !job.stopRequested && job.enabled === false &&
        job.maxRuns === run.admissionMaxRuns) job.enabled = run.previous.enabled;
  }

  // A host acknowledgement is not permission to merge stale accounting into
  // a replacement run. Retry a bounded exact-reservation checkpoint, preserving
  // unrelated concurrent job edits and any user pause/stop.
  async function checkpointAdmission(scope, run, submitted) {
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    const admittedAt = now();
    for (let attempt=0; attempt<3; attempt++) {
      const fresh = await read(scope);
      const live = fresh.jobs.find(entry=>entry.id===run.jobID);
      if (scope.active !== run || live?.v2Run?.id !== run.id || live.v2Run.status !== "admitting") break;
      let disabledByAdmission = false;
      if (run.kind !== "cadence") {
        if ((live.runCount || 0) !== run.previous.runCount || (live.lastRunAt || 0) !== run.previous.lastRunAt) break;
        live.runCount = run.previous.runCount + 1;
        live.lastRunAt = admittedAt;
        disabledByAdmission = live.enabled !== false && live.maxRuns > 0 && live.runCount >= live.maxRuns;
        if (disabledByAdmission) live.enabled = false;
      }
      // Cadence compaction does not consume the scheduled action's trigger.
      // In particular, keep a due retry through this maintenance admission.
      if (run.kind !== "cadence") {
        if (live.runNowRequestedAt === submitted.runNowRequestedAt) delete live.runNowRequestedAt;
        if (live.retryNotBefore === submitted.retryNotBefore) delete live.retryNotBefore;
        if (live.watchTriggered === submitted.watchTriggered) live.watchTriggered = false;
      }
      live.v2Run = {...live.v2Run, status:"admitted", inboxID:run.inboxID, shellID:run.shellID};
      if (await writeState(scope.directory,scope.sessionID,fresh,{expectedReservation})) {
        run.admittedAt = run.kind === "cadence" ? undefined : admittedAt;
        run.disabledByAdmission = disabledByAdmission;
        run.admissionMaxRuns = live.maxRuns;
        return fresh.jobs.find(entry=>entry.id===run.jobID);
      }
    }
    throw new Error("Native admission acknowledged but its exact local checkpoint could not be confirmed");
  }

  async function pauseUncertainAdmission(scope, run, detail) {
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    for (let attempt=0; attempt<3; attempt++) {
      const fresh = await read(scope);
      const live = fresh.jobs.find(entry=>entry.id===run.jobID);
      if (scope.active!==run || live?.v2Run?.id!==run.id) return false;
      if (!live.stopRequested && !live.paused) policy.pause(live,"admission-uncertain",true);
      live.lastError=detail;
      if (await writeState(scope.directory,scope.sessionID,fresh,{expectedReservation})) return true;
    }
    return false;
  }

  // A restart loses the in-memory run, not the durable admission. Only an
  // exact native prompt cancellation can settle that orphan here. If the
  // admission checkpoint was lost, also require a definitively dead local
  // owner. An idle event, missing item or elapsed time is not terminal evidence.
  async function recoverPersistedInboxEvent(scope,event) {
    if (event.nativeInboxEvent!==true || !["delivered","cancelled"].includes(event.action) ||
        typeof event.inboxID!=="string" || !/^msg_loop_[0-9a-f]{32}$/.test(event.inboxID)) return undefined;
    const allowed=()=>current(scope)&&!eventStreamLost&&!scope.active&&!scope.admissionPending;
    if (!allowed()) return undefined;
    for (let attempt=0;attempt<3;attempt++) {
      const state=await read(scope);
      if (!allowed()) return undefined;
      const matches=state.jobs.filter(job=>{
        const run=job.v2Run;
        return run?.id===event.inboxID && run.kind==="prompt" &&
          ((run.status==="admitted" && run.inboxID===event.inboxID) ||
           (run.status==="admitting" && run.phase==="admitting" &&
            (run.inboxID===undefined || run.inboxID===event.inboxID) &&
            (event.action==="delivered" || reservationOwnerGone(run))));
      });
      if (matches.length!==1) return undefined;
      const job=matches[0], run=job.v2Run;
      const expectedReservation={jobID:job.id,runID:run.id};
      if (event.action==="delivered") {
        if (run.delivered===true) return result({reason:"delivery-already-recorded"});
        job.v2Run={...run,delivered:true,inboxID:event.inboxID};
        // Delivery does not confirm accounting or terminal execution.
      } else {
        if (run.delivered===true) return result({reason:"stale-inbox-cancellation"});
        if (!job.paused && !job.stopRequested) policy.pause(job,"recovered-inbox-cancelled");
        // Preserve accounting: this process cannot reconstruct the previous
        // owner's exact charged counters or concurrent user edits.
        job.lastTerminalAt=now();
        job.lastFinalization="recovered-inbox-cancelled";
        delete job.v2Run;
        if (job.stopRequested) state.jobs=state.jobs.filter(entry=>entry.id!==job.id);
      }
      if (!allowed()) return undefined;
      if (await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) {
        const reason=event.action==="delivered"?"recovered-inbox-delivered":"recovered-inbox-cancelled";
        await note(scope,reason,{jobID:job.id,inboxID:event.inboxID});
        if (event.action==="cancelled") await schedule(scope);
        return result({reason});
      }
    }
    return result({reason:"inbox-recovery-conflict"});
  }

  // Record delivery on the same reservation so a later replayed cancellation
  // cannot release a delivered prompt merely because the runtime restarted.
  async function checkpointDelivery(scope, run) {
    if (run.kind!=="prompt") return;
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    for (let attempt=0; attempt<3; attempt++) {
      if (!current(scope) || eventStreamLost || scope.active!==run) return;
      const state=await read(scope);
      const job=state.jobs.find(entry=>entry.id===run.jobID);
      if (!current(scope) || eventStreamLost || scope.active!==run || job?.v2Run?.id!==run.id) return;
      if (job.v2Run.delivered===true) return;
      job.v2Run={...job.v2Run,delivered:true};
      if (await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) return;
    }
    await note(scope,"delivery-checkpoint-conflict",{jobID:run.jobID,runID:run.id});
  }

  async function resumeFailedActive(scope, run, reason, stillValid, retryDelayMs = 0) {
    if (reason !== "session.execution.failed") return undefined
    if (!Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 900000) return undefined
    if (run.kind !== "prompt" || run.delivered !== true || run.foreground || run.finalizationStarted || scope.backgroundPending) return undefined

    let retryAt
    const released = await releaseOwnedTerminal(scope, run, job => {
      if (job.v2Run.status !== "admitted" || job.v2Run.delivered !== true) return false
      if (job.resumeOnFailure !== true || job.paused || job.stopRequested) return false
      const previous = job.resumeFailures ?? 0
      const counted = job.failureCount ?? 0
      const configured = job.maxFailures ?? 0
      // A damaged counter or budget must never silently authorize replay.
      if (![previous, counted, configured].every(value => Number.isSafeInteger(value) && value >= 0) ||
          previous >= Number.MAX_SAFE_INTEGER || counted >= Number.MAX_SAFE_INTEGER) return false
      const failures = previous + 1
      const budget = configured > 0 ? configured : 5
      if (failures >= budget || !eligible(job)) return false // fall through to normal pause
      job.resumeFailures = failures
      job.failureCount = counted + 1
      job.lastTerminalAt = now()
      job.lastFinalization = "execution-failed"
      retryAt = now() + Math.max(retryDelayMs, Math.min(300000, 5000 * 2 ** (failures - 1)))
      job.retryNotBefore = retryAt
    }, stillValid, true)

    // The callback can run before a losing CAS. Require an actual owned write,
    // not an idempotent release of a reservation that another writer replaced.
    if (!released || retryAt === undefined) return undefined
    if (scope.active === run) {
      clear(scope, "deadline")
      delete scope.active
    }
    await note(scope, "failure-resume", { jobID: run.jobID, retryAt })
    await schedule(scope) // schedule, not advance: honour the backoff
    return result({ reason: "failure-resume" })
  }

  async function cancelPending(scope, state) {
    const run = scope.active;
    if (eventStreamLost || !run || run.delivered || !["prompt","command"].includes(run.kind) ||
        !run.inboxID || typeof options.cancel !== "function") return false;
    const fresh = await read(scope);
    const job = fresh.jobs.find(entry=>entry.id===run.jobID);
    if (eventStreamLost || !current(scope) || scope.active!==run || run.delivered || job?.v2Run?.id!==run.id || job.v2Run.delivered===true) return false;
    let cancelled = false;
    try {
      cancelled = (await awaitNativeLoopAdmission(() => {
        if (eventStreamLost || !current(scope) || scope.active!==run || run.delivered) return false;
        return options.cancel({sessionID:scope.sessionID,inboxID:run.inboxID});
      },10000)) === true;
    } catch (error) { report(error); }
    if (!cancelled || scope.active!==run || run.delivered) return false;
    const released=await releaseOwnedTerminal(scope,run,live=>{
      if (live.v2Run.delivered===true) return false;
      refundAdmission(live,run);
      live.lastTerminalAt=now();
      live.lastFinalization="inbox-cancelled";
    });
    if (!released) return false;
    if (scope.active===run) delete scope.active;
    clear(scope,"deadline");
    return true;
  }

  async function releaseOwnedTerminal(scope, run, update, stillValid = () => !eventStreamLost && current(scope) && scope.active === run, requireOwned = false) {
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    for (let attempt=0; attempt<3; attempt++) {
      if (!stillValid()) return false;
      const fresh = await read(scope);
      if (!stillValid()) return false;
      const job = fresh.jobs.find(entry => entry.id === run.jobID);
      if (job?.v2Run?.id !== run.id) return !requireOwned;
      if (update(job) === false) return false;
      delete job.v2Run;
      if (job.stopRequested) fresh.jobs = fresh.jobs.filter(entry => entry.id !== job.id);
      if (await writeState(scope.directory, scope.sessionID, fresh, {expectedReservation})) return true;
    }
    await note(scope, "terminal-release-conflict", {jobID:run.jobID,runID:run.id});
    return false;
  }

  // Only a host-confirmed terminal shell response may release this admission.
  async function settleFailedShell(scope, run) {
    if (scope.active !== run) return result({reason:"stale-shell-terminal"});
    if (!await releaseOwnedTerminal(scope, run, job => {
      job.lastTerminalAt = now();
      job.lastFinalization = "shell-failed";
      if (!job.stopRequested && !job.paused) policy.pause(job, "shell-failed", true);
    })) return result({reason:"terminal-release-conflict"});
    clear(scope, "deadline");
    if (scope.active === run) delete scope.active;
    await note(scope, "shell-failed", {jobID:run.jobID});
    await schedule(scope);
    return result({reason:"shell-failed"});
  }

  async function finish(scope) {
    const run = scope.active;
    if (!run || scope.compaction || scope.busy || scope.backgroundPending) return result({reason:"no-terminal-boundary"});
    if ((run.kind === "prompt" && !run.delivered) || (run.kind === "command" && !run.commandFinished) ||
        (run.kind === "shell" && !run.shellFinished) ||
        (["compact", "cadence"].includes(run.kind) && (!run.compactionStarted || !run.compactFinished))) {
      return result({reason:"awaiting-owned-completion"});
    }
    const epoch = scope.epoch;
    const settled = () => !eventStreamLost && current(scope) && scope.active === run && scope.epoch === epoch &&
      !scope.busy && !scope.compaction && !scope.backgroundPending;
    const state = await read(scope);
    if (!settled()) return result({reason:"terminal-boundary-changed"});
    const job = state.jobs.find(entry=>entry.id===run.jobID);
    let terminalOutcome="review";
    if (job?.v2Run?.id === run.id) {
      const expectedReservation = {jobID:run.jobID,runID:run.id};
      const baseline = JSON.stringify(job);
      // Every side-effectful finalization phase must still see the exact
      // reserved snapshot. A stop or edit in another process invalidates it.
      const canFinalize = async () => {
        if (!settled() || run.foreground) return false;
        if (typeof options.scopeAllowed === "function" && !await options.scopeAllowed(scope)) return false;
        if (!settled() || await goalReserves(scope) || !settled()) return false;
        const fresh = await read(scope);
        const live = fresh.jobs.find(entry=>entry.id===run.jobID);
        return settled() && !run.foreground && JSON.stringify(live) === baseline;
      };
      let review = Boolean(run.finalizationStarted) || job.v2Run.status !== "admitted";
      let outcome="review";
      if (["compact","cadence"].includes(run.kind)) {
        job.lastCompactAt = now();
        job.lastCompactRunCount = job.runCount || 0;
        if (!review) outcome="compacted";
      } else if (!job.paused && !run.foreground && !review) {
        run.finalizationStarted = true;
        try {
          if (await canFinalize()) {
            outcome = await policy.finish(scope, job, canFinalize);
            review = outcome === "review" || !await canFinalize();
          } else review = true;
        } catch (error) {
          review = true;
          await note(scope, "finalization-error", {jobID:job.id,message:String(error?.message || error)});
        }
      }
      if (!settled()) return result({reason:"terminal-boundary-changed"});
      // An explicitly paused or foreground-interrupted model turn can have
      // a real terminal without a successful Loop-owned finalization.
      if (outcome==="review") review=true;
      let committed = false;
      if (!review) {
        delete job.v2Run;
        job.lastTerminalAt = now();
        job.lastFinalization = outcome;
        if (outcome==="finalized" || outcome==="compacted") job.lastCompletedAt = job.lastTerminalAt;
        if (outcome === "finalized") job.resumeFailures = 0;
        if (job.stopRequested) state.jobs = state.jobs.filter(entry=>entry.id!==job.id);
        committed = await writeState(scope.directory, scope.sessionID, state, {expectedReservation});
      }
      if (!committed) {
        // The terminal is known, but the old verification/checkpoint result
        // may no longer describe this job. Release without replaying hooks.
        run.finalizationStarted = true;
        committed = await releaseOwnedTerminal(scope, run, live => {
          live.lastTerminalAt = now();
          live.lastFinalization = "review";
          delete live.lastVerifyChecklistDigest;
          if (!live.stopRequested && !live.paused) policy.pause(live,"finalization-changed");
        }, settled);
        if (!committed) return result({reason:"terminal-release-conflict"});
      } else {
        terminalOutcome=outcome;
        if (settled() && !job.stopRequested && (job.paused || job.enabled === false)) {
          // Notifications are advisory. An error after a durable terminal
          // commit must not strand the in-memory owner.
          try {
            if (!await goalReserves(scope) && settled()) await policy.notify(scope,job,job.pauseReason||(outcome==="finalized"||outcome==="compacted"?"completed":outcome));
          } catch(error) { report(error); }
        }
      }
    }
    clear(scope,"deadline");
    if (scope.active===run) delete scope.active;
    await note(scope,terminalOutcome==="finalized"||terminalOutcome==="compacted"?"completed":"terminal-"+terminalOutcome,{jobID:run.jobID,kind:run.kind,foreground:Boolean(run.foreground),outcome:terminalOutcome});
    return advance(scope);
  }

  // No native request has been invoked on this path. Release only our exact
  // durable marker, preserving a concurrent stop and never touching a peer.
  async function withdrawPreparation(scope, run, reason, pauseForReview = false) {
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    for (let attempt=0; attempt<3; attempt++) {
      const fresh = await read(scope);
      const job = fresh.jobs.find(entry => entry.id === run.jobID);
      if (job?.v2Run?.id !== run.id) break;
      if (pauseForReview && !job.paused && !job.stopRequested) policy.pause(job, reason);
      delete job.v2Run;
      if (job.stopRequested) fresh.jobs = fresh.jobs.filter(entry => entry.id !== job.id);
      if (await writeState(scope.directory, scope.sessionID, fresh, {expectedReservation})) break;
      if (attempt === 2) {
        await note(scope, "preparation-release-conflict", {jobID:run.jobID});
        await schedule(scope);
        return result({reason:"preparation-release-conflict"});
      }
    }
    await schedule(scope);
    return result({ reason });
  }

  async function dispatch(scope, state, job, kind) {
    const epoch = scope.epoch
    const isCurrent = () => !eventStreamLost && current(scope) && scope.epoch === epoch && !scope.busy && !scope.compaction && !scope.backgroundPending
    let request
    if (kind === "prompt") request = { sessionID: scope.sessionID, id: id(), text: "", delivery: "queue", metadata: { opencode_loop_v2: true, opencode_loop_job: job.id } }
    else if (kind === "compact" || kind === "cadence") request = { sessionID: scope.sessionID, id: id(), delivery: "queue" }
    else if (kind === "shell") request = { sessionID: scope.sessionID, id: id(), command: String(job.action).replace(/^[!$]\s*/, ""), timeoutMs: job.timeoutMs }
    else {
      const [name, text] = splitFirst(String(job.action).replace(/^\/+/, ""))
      request = { sessionID: scope.sessionID, command: name, arguments: text || "", delivery: "queue" }
    }
    if (!isCurrent()) return result({ reason: "foreground-or-compaction" })
    // Recheck after asynchronous prompt construction and preflight. A native
    // /goal may have started while Loop was preparing this dispatch.
    if (await goalReserves(scope)) {
      deferForGoal(scope)
      return result({ reason: "goal-owns-session" })
    }
    if (!isCurrent()) return result({reason:"foreground-or-compaction"});
    if (job.dryRun) {
      if (kind === "prompt") request.text = `${PREFIX}\n\n${await policy.buildPrompt(scope.directory, job)}`;
      if (!isCurrent()) return result({ reason: "foreground-or-compaction" });
      policy.pause(job, "dry-run")
      if (!isCurrent() || !await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[job.id]})) {
          await schedule(scope);
          return result({reason:"pre-dispatch-state-conflict"});
        }
        await schedule(scope);
      return result({ dryRun: true, request })
    }
    if (kind === "shell" && job.safe) {
      const { dangerousShell } = await import("../runtime/job-workspace.js")
      if (dangerousShell(request.command)) {
        policy.pause(job, "unsafe-shell", true)
        if (!isCurrent() || !await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[job.id]})) {
          await schedule(scope);
          return result({reason:"pre-dispatch-state-conflict"});
        }
        await schedule(scope);
        return result({ reason: "unsafe-shell" })
      }
    }
    const run = {
      id: request.id || id(), jobID: job.id, kind, createdAt: now(), delivered: false,
      previous: { runCount: job.runCount || 0, lastRunAt: job.lastRunAt || 0, enabled: job.enabled },
    }
    scope.admissionPending = true
    job.v2Run = { id: run.id, kind, status: "admitting", phase: "reserved", createdAt: run.createdAt, ownerPID: process.pid, ownerHost: loopOwnerHostname() }
    let claimed = false
    let peerBlocked = false
    try {
      const installed = typeof options.dedicatedGoalInstalled !== "function" || await options.dedicatedGoalInstalled()
      const claim = async () => {
        if (!isCurrent()) return false
        // Recheck the private Goal shard only inside the shared lease. The
        // pre-lock native RPC checks cannot serialize independent writers.
        if (installed && await nativeGoalReservesSession(scope.directory,scope.sessionID)) {
          peerBlocked=true
          return false
        }
        if (!isCurrent()) return false
        return writeState(scope.directory,scope.sessionID,state,{admission:{jobID:run.jobID,runID:run.id}})
      }
      claimed = installed ? await withGoalAdmissionLease(scope.directory,scope.sessionID,claim) : await claim()
    } catch (error) {
      report(error)
      await note(scope,"admission-lease-error",{jobID:run.jobID,message:String(error?.message||error)})
      // A release failure after publication leaves a durable reservation.
      // Never invoke the host when the write/lease result is uncertain.
    } finally { scope.admissionPending = false }
    if (peerBlocked) {
      deferForGoal(scope)
      return result({reason:"goal-owns-session"})
    }
    if (!claimed) {
      await note(scope, "admission-conflict", { jobID: run.jobID })
      await schedule(scope)
      return result({ reason: "admission-conflict" })
    }
    job = state.jobs.find(entry => entry.id === run.jobID);
    if (!isCurrent() || !job || !eligible(job)) return withdrawPreparation(scope, run, "admission-withdrawn");
    const reserved = await goalReserves(scope);
    if (reserved || !isCurrent()) {
      const withdrawn = await withdrawPreparation(scope, run, reserved ? "goal-owns-session" : "admission-withdrawn");
      if (reserved) deferForGoal(scope);
      return withdrawn;
    }
    let latest = await read(scope);
    let liveJob = latest.jobs.find(entry => entry.id === run.jobID);
    const owns = candidate => isCurrent() && candidate?.v2Run?.id === run.id &&
      eligible(candidate) && !latest.jobs.some(entry => entry.id !== run.jobID && entry.v2Run);
    if (!owns(liveJob) || JSON.stringify(liveJob) !== JSON.stringify(job)) {
      return withdrawPreparation(scope, run, "admission-withdrawn");
    }
    state = latest;
    job = liveJob;
    // Preflight and branch changes are real side effects. They must not run
    // before the reservation is durable, even when no model prompt is sent.
    const expectedReservation = {jobID:run.jobID,runID:run.id};
    // Publish the preparing phase and confirm it before calling policy.prepare.
    job.v2Run={...job.v2Run,phase:"preparing"};
    if (!await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) {
      return withdrawPreparation(scope,run,"preparation-checkpoint-conflict",true);
    }
    job=state.jobs.find(entry=>entry.id===run.jobID);
    if (!isCurrent() || job?.v2Run?.id!==run.id || job.v2Run.phase!=="preparing" || !eligible(job)) {
      return withdrawPreparation(scope,run,"preparation-interrupted",true);
    }
    const preparationBaseline = JSON.stringify(job);
    const canPrepare = async () => {
      if (!isCurrent()) return false;
      if (typeof options.scopeAllowed === "function" && !await options.scopeAllowed(scope)) return false;
      if (!isCurrent() || await goalReserves(scope) || !isCurrent()) return false;
      const observed = await read(scope);
      const entry = observed.jobs.find(candidate=>candidate.id===run.jobID);
      return isCurrent() && entry?.v2Run?.id===run.id && eligible(entry) &&
        !observed.jobs.some(candidate=>candidate.id!==run.jobID && candidate.v2Run) &&
        JSON.stringify(entry)===preparationBaseline;
    };
    let prepared = false;
    try {
      prepared = await policy.prepare(scope, job, canPrepare);
      // A failed intermediate gate invalidates this preparation permanently.
      // Do not allow a later successful probe to revive an empty prompt.
      if (prepared && kind === "prompt") {
        prepared = await canPrepare();
        if (prepared) request.text = `${PREFIX}\n\n${await policy.buildPrompt(scope.directory, job)}`;
      }
      if (prepared) prepared = await canPrepare();
    } catch (error) {
      policy.pause(job, "preparation-failed", true);
      job.lastError = String(error?.message || error);
    }
    if (!prepared || !isCurrent() || !eligible(job)) {
      if (!job.paused && job.enabled !== false) policy.pause(job, "preparation-interrupted");
      const reason = job.pauseReason || "preparation-interrupted";
      delete job.v2Run;
      if (!await writeState(scope.directory, scope.sessionID, state, {expectedReservation})) {
        return withdrawPreparation(scope, run, "preparation-conflict", true);
      }
      await schedule(scope);
      return result({reason});
    }
    job.v2Run = {...job.v2Run, phase:"admitting"};
    const preparedSnapshot = JSON.stringify(job);
    if (!await writeState(scope.directory, scope.sessionID, state, {expectedReservation})) {
      return withdrawPreparation(scope, run, "preparation-conflict", true);
    }
    // The peer, location or foreground boundary may have changed during
    // preparation. Do not replay preflight automatically after withdrawal.
    const peer = await goalReserves(scope);
    if (peer || !isCurrent() || (typeof options.scopeAllowed === "function" && !await options.scopeAllowed(scope))) {
      return withdrawPreparation(scope, run, peer ? "goal-owns-session-after-preparation" : "preparation-interrupted", true);
    }
    latest = await read(scope);
    liveJob = latest.jobs.find(entry => entry.id === run.jobID);
    if (!owns(liveJob) || JSON.stringify(liveJob) !== preparedSnapshot) {
      return withdrawPreparation(scope, run, "preparation-conflict", true);
    }
    state = latest;
    job = liveJob;
    scope.active = run;
    // Exact requested IDs also let a later terminal event identify an
    // operation whose response was lost. Commands have no such guarantee.
    run.inboxID = request.id;
    if (kind === "shell") run.shellID = request.id;
    clear(scope, "timer");
    let invoked = false;
    try {
      const invoke = () => {
        if (!isCurrent() || scope.active !== run) throw new Error("Native admission boundary changed before invocation");
        invoked = true;
        if (kind === "prompt") return options.prompt(request);
        if (kind === "compact" || kind === "cadence") return options.compact(request);
        if (kind === "shell") return options.shell(request);
        return options.command(request);
      };
      const raw = await awaitNativeLoopAdmission(invoke);
      const response = raw?.data ?? raw;
      if (raw === false || raw?.accepted === false || raw?.error ||
          response === false || response?.accepted === false || response?.error) {
        const failure = raw?.error ?? response?.error;
        throw new Error(String(failure?.message || failure || "Native admission rejected"));
      }
      const confirmedID=response?.id ?? response?.shell?.id ?? raw?.id;
      if (kind==="prompt" && confirmedID!==request.id) {
        throw new Error("Native prompt response did not confirm the requested inbox ID");
      }
      if (request.id && confirmedID && confirmedID!==request.id) {
        throw new Error("Native admission returned an unexpected identity");
      }
      run.inboxID = confirmedID || request.id;
      run.shellID = kind === "shell" ? (confirmedID || request.id) : undefined;
      job = await checkpointAdmission(scope,run,job);
      await note(scope, "admitted", { jobID: job.id, kind, inboxID: run.inboxID, runCount: job.runCount })
      if (!eventStreamLost && current(scope) && job.timeoutMs > 0) {
        scope.deadline = setTimer(() => enqueue(scope, () => scope.active === run ? pauseActive(scope, "timeout-waiting-for-host-boundary") : result()).catch(report), Math.min(job.timeoutMs, 2_147_483_647))
        scope.deadline?.unref?.()
      }
      if (kind === "command" && !eventStreamLost && current(scope)) {
        Promise.resolve().then(async () => {
          if (eventStreamLost || !current(scope) || scope.active!==run) return false;
          const response=await options.wait({sessionID:scope.sessionID});
          const payload=response?.data ?? response;
          if (response===false || response?.accepted===false || response?.error ||
              payload===false || payload?.accepted===false || payload?.error) {
            throw new Error("Native command wait was rejected or failed");
          }
          return true;
        }).then(
          confirmed=>enqueue(scope,async()=>{
            if (!confirmed || eventStreamLost || scope.active!==run) return result();
            run.commandFinished=true;
            return finish(scope);
          }),
          ()=>enqueue(scope,()=>!eventStreamLost && scope.active===run
            ? pauseActive(scope,"command-wait-uncertain")
            : result({reason:"stale-command-failure"})),
        ).catch(report);
      }
      if (kind === "shell" && response?.status && response.status !== "running") {
        run.shellFinished = true
        if (response.status !== "exited" || typeof response.exit !== "number" || response.exit !== 0) return settleFailedShell(scope, run)
        return finish(scope)
      }
      return result({ dispatched: true, job, kind, request })
    } catch (error) {
      if (!invoked) {
        // No native call escaped this runtime. Do not strand a reservation
        // solely because a foreground hook changed the dispatch gate.
        if (scope.active===run) delete scope.active;
        return withdrawPreparation(scope,run,"admission-withdrawn-before-invocation",true);
      }
      // A lost response may follow a successful host admission. Preserve its ID
      // and pause instead of charging a run or blindly creating another input.
      const detail = error instanceof Error ? error.message : String(error);
      const preserved = await pauseUncertainAdmission(scope,run,detail);
      await note(scope,"admission-failed",{jobID:run.jobID,message:detail,checkpointPreserved:preserved});
      return result({reason:"admission-uncertain",error:detail});
    }
  }

  // A durable "reserved" phase precedes every side-effectful preparation.
  // Only recover that phase after a same-host owner PID is definitively gone.
  // Older receipts, preparation already started, and ambiguous admissions
  // always remain reserved. Never use elapsed time as ownership evidence.
  function localReservationOwner(run) {
    return isLocalReservationOwner(run);
  }

  function unstartedOwnerCandidate(job) {
    const run=job?.v2Run;
    return run?.status==="admitting" && run.phase==="reserved" && localReservationOwner(run);
  }

  function reservationOwnerGone(run) {
    return isReservationOwnerGone(run);
  }

  function abandonedBeforePreparation(job) {
    return unstartedOwnerCandidate(job) && reservationOwnerGone(job.v2Run);
  }

  async function recoverUnstartedReservation(scope, state, idle) {
    const candidate=state.jobs.filter(job=>job.v2Run);
    if (candidate.length!==1 || !abandonedBeforePreparation(candidate[0]) || !idle()) return false;
    const job=candidate[0], run=job.v2Run;
    const expectedReservation={jobID:job.id,runID:run.id};
    // This is not a run failure or a retry. Pause the saved job for review;
    // retain its counters, and remove only an explicitly stopped job.
    if (!job.paused && !job.stopRequested) policy.pause(job,"abandoned-before-preparation");
    job.lastTerminalAt=now();
    job.lastFinalization="abandoned-before-preparation";
    delete job.v2Run;
    if (job.stopRequested) state.jobs=state.jobs.filter(entry=>entry.id!==job.id);
    if (!idle()) return false;
    if (!await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) return false;
    await note(scope,"abandoned-before-preparation",{jobID:job.id,runID:run.id});
    return true;
  }

  // Mirror of recoverUnstartedReservation for the admitted+delivered case: the
  // agent finished (or died) on a previous host and its terminal event was
  // never observed by the restarted scheduler. Release only a single,
  // definitively stale reservation; never use elapsed time as ownership
  // evidence. A stopped job is removed, matching the stop flow's own release.
  async function recoverStaleDeliveredAdmission(scope, state, idle) {
    const candidate=state.jobs.filter(job=>job.v2Run && isStaleDeliveredAdmission(job.v2Run));
    if (candidate.length!==1 || !idle()) return false;
    const job=candidate[0], run=job.v2Run;
    const expectedReservation={jobID:job.id,runID:run.id};
    // This is not a run failure or a retry. Pause the saved job for review;
    // retain its counters, and remove only an explicitly stopped job.
    if (!job.paused && !job.stopRequested) policy.pause(job,"recovered-stale-admission");
    job.lastTerminalAt=now();
    job.lastFinalization="recovered-stale-admission";
    delete job.v2Run;
    if (job.stopRequested) state.jobs=state.jobs.filter(entry=>entry.id!==job.id);
    if (!idle()) return false;
    if (!await writeState(scope.directory,scope.sessionID,state,{expectedReservation})) return false;
    await note(scope,"recovered-stale-admission",{jobID:job.id,runID:run.id});
    return true;
  }

  async function advance(scope) {
    if (eventStreamLost) return result({ reason: "event-stream-unavailable" })
    if (!current(scope) || scope.busy || scope.compaction || scope.active || scope.backgroundPending) return result({ reason: "host-not-idle" })
    const epoch = scope.epoch
    const state = await read(scope)
    clear(scope, "companionTimer")
    if (eventStreamLost || !current(scope) || scope.epoch !== epoch || scope.busy || scope.compaction || scope.active || scope.backgroundPending) return result({ reason: "host-not-idle" })
    const unresolved = (state.jobs || []).filter(job => job.v2Run)
    if (unresolved.length) {
      const idle=()=>!eventStreamLost&&current(scope)&&scope.epoch===epoch&&!scope.busy&&!scope.compaction&&!scope.active&&!scope.admissionPending&&!scope.backgroundPending;
      if (await recoverUnstartedReservation(scope,state,idle)) {
        await schedule(scope);
        return result({reason:"abandoned-before-preparation"});
      }
      if (await recoverStaleDeliveredAdmission(scope,state,idle)) {
        await schedule(scope);
        return result({reason:"recovered-stale-admission"});
      }
      await schedule(scope);
      return result({reason:"persisted-admission-reserved",unresolved:unresolved.length});
    }
    if (!(state.jobs || []).some(eligible)) return result()
    if (await goalReserves(scope)) {
      deferForGoal(scope)
      return result({ reason: "goal-owns-session" })
    }
    delete scope.goalRetryDelay
    // Rotate eligible jobs, retaining stored list order for selectors.
    const candidates=[...(state.jobs||[])].sort((a,b)=>{
      const ar=Number(a.runNowRequestedAt)||0,br=Number(b.runNowRequestedAt)||0;
      if (Boolean(ar)!==Boolean(br)) return ar?-1:1;
      if (ar&&br&&ar!==br) return ar-br;
      return (Number(a.lastRunAt)||0)-(Number(b.lastRunAt)||0) ||
        (Number(a.runCount)||0)-(Number(b.runCount)||0);
    });
    for (const job of candidates) {
      if (!eligible(job)) continue
      if (blocked(job).length) continue
      if (job.watchPaths?.length && await policy.watchChanged(scope.directory, job)) job.watchTriggered = true
      const safe = () => !eventStreamLost && current(scope) && !scope.busy && !scope.compaction && !scope.active && !scope.backgroundPending && scope.epoch === epoch
      if (!safe()) return result({ reason: "foreground-or-compaction" })
      // Stop conditions apply even when a future timer or watch is not due.
      // Commit asynchronous stop decisions against the exact selected job.
      let mayContinue;
      try { mayContinue=await policy.checkStop(scope,job); }
      catch(error) {
        if (!safe()) return result({reason:"terminal-boundary-changed"});
        policy.pause(job,"stop-check-unavailable");
        job.lastError=String(error?.message||error).slice(0,1000);
        mayContinue=false;
      }
      if (!safe()) return result({reason:"terminal-boundary-changed"});
      if (!mayContinue) {
        if (!await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[job.id]})) {
          await schedule(scope);
          return result({reason:"stop-check-conflict"});
        }
        const stopped=state.jobs.find(entry=>entry.id===job.id);
        if (safe() && stopped?.paused && !stopped.v2Run) {
          try {
            if (!await goalReserves(scope) && safe()) await policy.notify(scope,stopped,stopped.pauseReason);
          } catch(error) { report(error); }
        }
        await schedule(scope);
        return result({reason:stopped?.pauseReason||"stop-check-settled"});
      }
      if (dueAt(job) > now()) continue
      const kind = actionKind(job.action, job)
      const cadence = kind !== "compact" && job.runCount > 0 && (
        (job.compactEveryRuns > 0 && job.runCount - (job.lastCompactRunCount || 0) >= job.compactEveryRuns) ||
        (job.compactEveryMs > 0 && now() - (job.lastCompactAt || Date.parse(job.createdAt)) >= job.compactEveryMs)
      )
      return dispatch(scope, state, job, cadence ? "cadence" : kind)
    }
    await schedule(scope)
    return result()
  }

  async function command(scope, event) {
    if (eventStreamLost && (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name) || ["loop-now", "loop-resume"].includes(event.name))) {
      return result({ accepted: false, error: "Loop event stream unavailable. Reload OpenCode and review unresolved admissions before starting or resuming work." })
    }
    const readOnly=["loop-status","loop-export"].includes(event.name);
    const state = readOnly ? await peekState(scope.directory,scope.sessionID) : await read(scope)
    if (eventStreamLost && (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name) || ["loop-now", "loop-resume"].includes(event.name))) return result({ accepted: false, error: "Loop event stream unavailable; reload OpenCode." })
    const target = String(event.arguments || "").trim() || "all"
    if (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name)) {
      const defaults = event.name === "loop" ? {} : presetDefaults(event.name)
      const normalized = normalizeLoopScheduleArgs(event.arguments || "", defaults)
      if (!normalized.ok) return result({ accepted: false, error: normalized.error })
      if (normalized.allowGoalOverlap) return result({ accepted: false, error: "Native Goal session reservation cannot be overridden; use another session." })
      const parsed = parseLoopArgs(normalized.args, normalized.defaults, true)
      if (!parsed.ok) return result({ accepted: false, error: parsed.error })
      parsed.job.scheduleMode = normalized.scheduleMode
      parsed.job.scheduleSyntax = normalized.scheduleSyntax
      if (normalized.scheduleSyntax === "after") {
        parsed.job.immediate = false
        parsed.job.maxRuns = 1
      }
      applyTestfixPreset(parsed.job, defaults)
      if (parsed.job.resumeOnFailure === true && actionKind(parsed.job.action, parsed.job) !== "prompt") return result({accepted:false,error:"--resume-on-failure requires a native prompt job."})
      const blockers = blocked(parsed.job)
      if (blockers.length) return result({ accepted: false, reason: "unsupported", blockers, error: blockers.join(" ") })
      const job = parsed.job
      job.name = String(job.name || "default")
      job.createdAt = new Date(now()).toISOString()
      job.lastRunAt = 0
      if (job.watchPaths?.length) job.watchSnapshot = await policy.snapshotPaths(scope.directory, job.watchPaths)
      const jobs = state.jobs || []
      if (!job.multi && jobs.some((other) => (other.name || "default") === job.name && other.v2Run)) return result({ accepted: false, error: "Pause/stop the existing in-flight job before replacing it." })
      state.jobs = job.multi ? jobs : jobs.filter((other) => (other.name || "default") !== job.name)
      state.jobs.push(job)
      if (eventStreamLost || !current(scope)) return result({accepted:false,error:"Scheduler changed while creating the job."});
      const replacedIDs=job.multi?[]:jobs.filter(other=>(other.name||"default")===job.name).map(other=>other.id);
      if (!await writeState(scope.directory,scope.sessionID,state,{expectedJobs:replacedIDs,replaceName:job.multi?undefined:job.name,newJobID:job.id})) {
        return result({accepted:false,reason:"state-conflict",error:"Loop jobs changed during creation. Reopen status and retry."});
      }
      try { await schedule(scope); }
      catch (error) {
        report(error);
        return result({accepted:true,job,warning:"Loop job was saved, but scheduling could not be confirmed. Inspect /loop-status before retrying."});
      }
      return result({ accepted: true, job });
    }
    if (event.name === "loop-status" || event.name === "loop-export") {
      const status = formatOpenCode2LoopStatus(state, now(), {liveReserved:Boolean(scope.active||scope.admissionPending),streamAvailable:!eventStreamLost})
      const text = event.name === "loop-export" ? JSON.stringify(state, null, 2) : status.text
      if (!current(scope) || (typeof options.scopeAllowed==="function" && !await options.scopeAllowed(scope))) {
        return result({accepted:false,error:"Loop report session location changed."});
      }
      // Status is a read-only query; resume:false still admits a native inbox item.
      if (event.name !== "loop-status") await sendNativeLoopReport(options.report,{sessionID:scope.sessionID,text},()=>current(scope));
      return result({ accepted: true, status });
    }
    if (!["loop-now", "loop-pause", "loop-resume", "loop-stop", "loop-remove", "loop-clear"].includes(event.name)) return { handled: false }
    if (event.name === "loop-clear" && target.toLowerCase() !== "all") return result({accepted:false,error:"/loop-clear accepts no job selector; use /loop-stop id:<job-id>."})
    const exactID = target.startsWith("id:") ? target.slice(3) : undefined
    if (exactID !== undefined && (state.jobs || []).filter(job => job.id === exactID).length !== 1) return result({accepted:false,error:"Selected Loop job no longer exists or its identity is ambiguous."})
    const matches = (job, index) => event.name === "loop-clear" || (exactID !== undefined ? job.id === exactID : matchJob(job, target, index))
    // Freeze the selected identities before awaiting a merged state write.
    const selectedIDs = new Set((state.jobs || []).filter(matches).map(job=>job.id))
    const hadUnresolved = (state.jobs || []).some(job => job.v2Run)
    const touchedIDs=new Set();
    const stopping=["loop-stop","loop-remove","loop-clear"].includes(event.name);
    let count = 0
    for (const [index, job] of (state.jobs || []).entries()) {
      if (!selectedIDs.has(job.id)) continue
      // Reject jobs which cannot run without a new user-defined budget/limit.
      if (["loop-now", "loop-resume"].includes(event.name) && (job.v2Run || job.enabled === false || (job.maxRuns > 0 && (job.runCount || 0) >= job.maxRuns) || blocked(job).length)) continue
      count++;
      touchedIDs.add(job.id)
      if (["loop-pause", "loop-stop", "loop-remove", "loop-clear"].includes(event.name)) {
        const stopping = event.name !== "loop-pause"
        policy.pause(job, stopping && (job.v2Run || scope.active?.jobID === job.id) ? "stop-awaiting-terminal" : "user-paused")
        if (stopping && (job.v2Run || scope.active?.jobID === job.id)) job.stopRequested = true
      } else if (!job.v2Run) {
        job.paused = false
        delete job.pauseReason
        delete job.stopRequested
        if (event.name === "loop-now" || event.name === "loop-resume") job.runNowRequestedAt = Math.max(1, now())
        if (event.name === "loop-resume") job.resumeFailures = 0
      }
    }
    if (!count) return result({ accepted: false, error: selectedIDs.size ? "Selected jobs are disabled, unsupported by this host, at their run limit, or have unresolved admissions; review them before resuming." : "No matching Loop jobs." })
    if (stopping) {
      state.jobs=state.jobs.filter(job=>!touchedIDs.has(job.id)||scope.active?.jobID===job.id||job.v2Run);
    }
    if (!current(scope) || (eventStreamLost && ["loop-now","loop-resume"].includes(event.name))) {
      return result({accepted:false,reason:"scheduler-changed",error:"Loop scheduler changed during the command; inspect status."});
    }
    if (!await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[...touchedIDs]})) {
      return result({accepted:false,reason:"state-conflict",error:"Selected Loop jobs changed during the command. Reopen status and retry."});
    }
    // Do not merge a second deletion from a stale pre-cancellation snapshot.
    // The exact cancellation settlement removes stop-requested jobs itself.
    try {
      if (state.jobs.some(job=>job.id===scope.active?.jobID&&job.paused)) await cancelPending(scope,state);
      const latest=await read(scope);
      await schedule(scope);
      return result({accepted:true,count,target,releasedReservation:hadUnresolved&&!scope.active&&!latest.jobs.some(job=>job.v2Run)});
    } catch(error) {
      report(error);
      return result({accepted:true,count,target,releasedReservation:false,warning:"Loop control change was saved, but its follow-up is uncertain. Inspect /loop-status before retrying."});
    }

  }

  async function onEvent(event) {
    if (disposed) return result({ reason: "disposed" })
    if (event?.kind === "server" && event.action === "disposed") { await dispose(); return result({ disposed: true }) }
    const scope = scopeFor(event)
    if (!scope) return { handled: false }
    // Hooks update these gates synchronously, even while file/host work awaits.
    if (event.kind === "background") {
      // The 2.4.4 idle hook reports jobs owned by this session and descendants.
      // Only this session's jobs will reliably wake it again; descendant jobs
      // are informational. Never dispatch or verify from inside the idle hook.
      const pending = event.pending === true
      if (pending && !scope.backgroundPending) scope.epoch++
      scope.backgroundPending = pending
      if (pending) clear(scope, "timer")
      return result({ reason: pending ? "waiting-for-background-work" : "background-clear" })
    }
    if (event.kind === "foreground") {
      scope.epoch++
      scope.busy = true
      if (scope.active) scope.active.foreground = true
      clear(scope, "timer")
      return result({ reason: "foreground-admission" })
    }
    if (event.kind === "compaction" && event.action === "started") {
      // The generic compaction hook and the raw start event describe the
      // same boundary. The hook has no input ID; never erase the raw identity
      // or already observed terminal information with that weaker signal.
      const existing = scope.compaction;
      const compactionReason = ["auto","manual"].includes(event.reason) ? event.reason : undefined;
      if (!existing || (existing.inputID && event.inputID && existing.inputID !== event.inputID) ||
          (existing.reason && compactionReason && existing.reason !== compactionReason)) {
        // A new compaction is a new activity boundary, even when the host
        // already reported busy. Invalidate queued older terminal events.
        scope.epoch++;
        scope.compaction = {ended:false,terminal:false,inputID:event.inputID,reason:compactionReason};
      } else {
        if (event.inputID && !existing.inputID) existing.inputID = event.inputID;
        if (compactionReason && !existing.reason) existing.reason = compactionReason;
      }
      // Host versions may differ in compaction inbox-delivery events. The
      // authoritative boundary is the published manual-compaction inputID
      // matching our admitted durable item, not delivery alone.
      if (
        ["compact", "cadence"].includes(scope.active?.kind)
        && event.reason === "manual"
        && event.inputID && event.inputID === scope.active.inboxID
      ) scope.active.compactionStarted = true
      scope.busy = true
      clear(scope, "timer")
      return result({ reason: "compacting" })
    }
    if (event.kind === "session" && event.action === "status" && ["busy", "retry"].includes(event.status)) {
      if (!scope.busy) scope.epoch++;
      scope.busy = true;
      clear(scope, "timer");
      return result()
    }
    if (event.kind === "session" && event.action === "deleted") {
      scope.deleted = true
      clear(scope, "timer"); clear(scope, "deadline"); clear(scope, "companionTimer")
      scopes.delete(scope.key)
      return result({ disposedScope: true })
    }
    // Foreground/compaction hooks can run while this event waits for an
    // earlier asynchronous task or a location lookup. Do not let an old
    // session terminal clear a newer busy boundary.
    const observedEpoch = scope.epoch;
    const sameBoundary = () => !eventStreamLost && current(scope) && scope.epoch === observedEpoch;
    return enqueue(scope, async () => {
      if ((event.kind === "session" || event.kind === "compaction") && !sameBoundary()) {
        return result({reason:"stale-activity-boundary"});
      }
      if (event.kind === "command" && event.action === "executed") return command(scope, event)
      if (event.kind === "inbox") {
        if (!scope.active) {
          const recovered=await recoverPersistedInboxEvent(scope,event);
          if (recovered) return recovered;
        }
        if (scope.active && event.inboxID && (scope.active.inboxID === event.inboxID || scope.active.id === event.inboxID)) {
          if (event.action === "delivered") {
            const run=scope.active;
            run.delivered=true;
            await checkpointDelivery(scope,run);
          }
          if (event.action === "cancelled") {
            const run = scope.active;
            if (run.delivered) return result({reason:"stale-inbox-cancellation"});
            if (!await releaseOwnedTerminal(scope, run, job => {
              if (job.v2Run.delivered===true) return false;
              refundAdmission(job,run);
              job.lastTerminalAt=now();
              job.lastFinalization="inbox-cancelled";
              if (!job.stopRequested && !job.paused) policy.pause(job,"inbox-cancelled");
            })) return result({reason:"terminal-release-conflict"});
            if (scope.active===run) delete scope.active;
            clear(scope,"deadline");
            await advance(scope)
            return result({ reason: "inbox-cancelled" })
          }
        }
        return result()
      }
      if (event.kind === "shell" && event.action === "uncertain" && scope.active?.kind === "shell" && event.shellID && scope.active.shellID === event.shellID) {
        const run=scope.active;
        return pauseActive(scope,"shell-termination-uncertain",true,()=>!eventStreamLost && current(scope) && scope.active===run);
      }
      if (event.kind === "shell" && event.action === "ended" && scope.active?.kind === "shell" && event.shellID && scope.active.shellID === event.shellID) {
        scope.active.shellFinished = true
        // A local shell terminal is not the terminal of a foreground model turn.
        if (event.status !== "exited" || event.code !== 0) {
          return settleFailedShell(scope, scope.active)
        }
        return finish(scope)
      }
      if ((event.kind === "session" && ["error", "failed", "interrupted"].includes(event.action)) || (event.kind === "compaction" && event.action === "failed")) {
        const run = scope.active
        // Unowned compaction failures must not pause unrelated scheduled Loop
        // work. An automated host summary can fail when no Loop job owns it,
        // and a different manual inputID cannot settle our pending request.
        if (event.kind === "compaction" && event.action === "failed") {
          if ((scope.compaction?.inputID && event.inputID && scope.compaction.inputID !== event.inputID) ||
              (scope.compaction?.reason && event.reason && scope.compaction.reason !== event.reason)) {
            return result({reason:"stale-compaction-terminal"});
          }
          const owned = ["compact","cadence"].includes(run?.kind) && event.reason==="manual" &&
            ((event.inputID && event.inputID===run.inboxID) || (!event.inputID && run.compactionStarted && scope.compaction?.inputID===run.inboxID));
          if (!owned) {
            // An unrelated summary error does not prove the foreground
            // execution has ended. Wait for its actual terminal boundary.
            const boundary=scope.compaction;
            if (boundary && (!event.inputID || !boundary.inputID || event.inputID===boundary.inputID)) {
              boundary.ended=true;
              // Execution success may arrive before the unrelated summary
              // failure. Consume both observations in either order, but
              // require an exact compaction identity for this early release.
              // finish() still requires the active run's own completion
              // evidence; never mark an unrelated manual compact finished.
              if (boundary.terminal && event.inputID && boundary.inputID===event.inputID && sameBoundary()) {
                delete scope.compaction;
                scope.busy=false;
                return scope.active ? finish(scope) : advance(scope);
              }
            }
            return result({reason:"unowned-compaction-failed"});
          }
        }
        // Capture before clearing the compaction boundary. A generic execution
        // failure may be the terminal of a failed/overlapping host summary.
        const compactionWasPending = Boolean(scope.compaction);
        delete scope.compaction;
        scope.busy=false;
        const detail = String(event.error || "").replace(/\s+/g, " ").trim().slice(0, 160)
        const reason = event.kind === "compaction"
          ? `compaction-failed${detail ? `: ${detail}` : ""}`
          : event.reason || `${event.kind}-${event.action}`
        if (!run) {
          await schedule(scope)
          return result({ reason: "unowned-session-error" })
        }
        const resumed = event.kind === "session" && !compactionWasPending && !event.retryBlocked
          ? await resumeFailedActive(scope, run, reason, () => sameBoundary() && scope.active === run, event.retryDelayMs)
          : undefined
        if (resumed) return resumed
        const pauseReason = event.retryBlocked ? reason + ": " + event.retryBlocked : reason;
        const paused = await pauseActive(scope, pauseReason, true, sameBoundary);
        if (paused.reason==="pause-conflict") return paused
        // A session error is not proof of an independent shell/compaction terminal.
        if (run && ((run.kind === "prompt" && run.delivered) || (["compact","cadence"].includes(run.kind) && event.kind === "compaction" && event.action === "failed"))) {
          if (!await releaseOwnedTerminal(scope, run, live => {
            live.lastTerminalAt=now();
            live.lastFinalization=event.kind==="compaction"?"compaction-failed":"execution-failed";
          }, () => sameBoundary() && scope.active===run)) return result({reason:"terminal-release-conflict"});
          if (scope.active===run) delete scope.active;
        }
        if (!scope.active) await schedule(scope)
        return paused
      }
      if (event.kind === "compaction" && event.action === "ended") {
        if ((scope.compaction?.inputID && event.inputID && scope.compaction.inputID!==event.inputID) ||
            (scope.compaction?.reason && event.reason && scope.compaction.reason!==event.reason)) {
          return result({reason:"stale-compaction-terminal"});
        }
        scope.compaction ||= { ended: false, terminal: false }
        scope.compaction.ended = true
        if (["compact","cadence"].includes(scope.active?.kind) && scope.active.compactionStarted &&
            event.reason==="manual" && (event.inputID===scope.active.inboxID || (!event.inputID && scope.compaction.inputID===scope.active.inboxID))) scope.active.compactFinished=true;
        if (!scope.compaction.terminal) return result({ reason: "awaiting-execution-terminal" })
      } else if (event.kind === "session" && event.action === "idle") {
        if (scope.compaction) { scope.compaction.terminal = true; if (!scope.compaction.ended) return result({ reason: "awaiting-compaction-end" }) }
      } else if (event.kind === "session" && event.action === "status" && event.status === "idle") {
        if (scope.active || scope.compaction) return result({ reason: "awaiting-execution-terminal" })
      } else return { handled: false }
      delete scope.compaction
      scope.busy = false
      return scope.active ? finish(scope) : advance(scope)
    })
  }

  async function wake(event) {
    const scope = scopeFor(event)
    return scope ? enqueue(scope, () => advance(scope)) : { handled: false }
  }
  function suspendEventStream() {
    if (eventStreamLost || disposed) return
    eventStreamLost = true
    for (const scope of scopes.values()) {
      scope.epoch++
      clear(scope, "timer")
      clear(scope, "deadline")
      clear(scope, "companionTimer")
    }
  }
  async function dispose() {
    if (disposed) return false
    disposed = true
    for (const scope of scopes.values()) { clear(scope, "timer"); clear(scope, "deadline"); clear(scope, "companionTimer") }
    await Promise.allSettled([...scopes.values()].map((scope) => scope.queue))
    scopes.clear()
    return true
  }
  return Object.freeze({ onEvent, wake, dispose, suspendSession, suspendEventStream, eventStreamAvailable: () => !eventStreamLost && !disposed, hasAdmission: (sessionID) => [...scopes.values()].some(scope => current(scope) && scope.sessionID === sessionID && Boolean(scope.active || scope.admissionPending)), scheduledCount: () => [...scopes.values()].filter((scope) => scope.timer !== undefined).length })
}
