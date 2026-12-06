import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createNativeLoopRuntime } from "../src/source/opencode2/native-runtime.js"
import { normalizeOpenCode2NativeEvent } from "../src/source/opencode2/events.js"
import { createOpenCode2EventBridge } from "../src/source/opencode2/event-bridge.js"
import { readState, writeState } from "../src/source/core/state.js"

let cases = 0
async function fixture(extra = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "loop-native-"))
  const scope = { directory, sessionID: "ses-native-test" }
  let clock = 10_000
  const prompts = [], compacts = [], shells = [], commands = [], hooks = [], timers = []
  const runtime = createNativeLoopRuntime({
    directory, now: () => clock,
    prompt: async (request) => { if (request.resume !== false) prompts.push(request); return { id: request.id } },
    compact: async (request) => { compacts.push(request); return { id: request.id } },
    shell: async (request) => { shells.push(request); return { id: request.id, status: "running" } },
    command: async (request) => { commands.push(request) },
    wait: async () => {},
    runShellCommand: async (command) => { hooks.push(command); return { code: 0, stdout: "ok", stderr: "" } },
    setTimer: (fn, delay) => { const timer = { fn, delay }; timers.push(timer); return timer },
    clearTimer: (timer) => { timer.cancelled = true },
    ...extra,
  })
  const event = (kind, action, data = {}) => runtime.onEvent({ ...scope, kind, action, ...data })
  return {
    runtime, scope, directory, prompts, compacts, shells, commands, hooks, timers, event,
    add: (args) => event("command", "executed", { name: "loop", arguments: args }),
    control: (name, args = "") => event("command", "executed", { name, arguments: args }),
    wake: () => runtime.wake(scope),
    state: () => readState(directory, scope.sessionID),
    complete: async (index = prompts.length - 1) => {
      await event("inbox", "delivered", { inboxID: prompts[index].id })
      await event("session", "status", { status: "busy" })
      return event("session", "idle")
    },
    tick: async (ms) => { clock += ms; const timer = timers.find((entry) => !entry.cancelled); assert.ok(timer, "expected a timer"); timer.cancelled = true; return timer.fn() },
    close: async () => { await runtime.dispose(); await rm(directory, { recursive: true, force: true }) },
  }
}
async function test(name, run, extra) {
  const f = await fixture(extra)
  try { await run(f); cases++; console.log(`ok ${cases}: ${name}`) }
  finally { await f.close() }
}

await test("explicit checklist stop prevents the next V2 model turn", async (f) => {
  await writeFile(path.join(f.directory, "TASK.md"), "- [ ] implement\n- [x] setup\n")
  const added = await f.add("0s --progress-file TASK.md --until-checklist-complete implement --max-runs 3")
  assert.equal(added.accepted, true)
  await f.wake()
  assert.equal(f.prompts.length, 1)
  await writeFile(path.join(f.directory, "TASK.md"), "- [x] implement\n- [x] setup\n")
  await f.complete()
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 1, "no redundant model prompt after host checks TASK.md")
  assert.equal(job.enabled, false)
  assert.equal(job.paused, true)
  assert.equal(job.pauseReason, "checklist-complete")
  assert.deepEqual(job.checklistStatus, { status: "complete", total: 2, pending: 0 })
})

await test("explicit checklist refuses missing project file instead of spending tokens", async (f) => {
  assert.equal((await f.add("0s --progress-file MISSING.md --until-checklist-complete implement")).accepted, true)
  await f.wake()
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 0)
  assert.equal(job.paused, true)
  assert.equal(job.pauseReason, "checklist-unavailable")
  assert.equal(job.lastChecklistError, "file-missing")
})

await test("an already-complete checklist still requires host verification when requested", async (f) => {
  await writeFile(path.join(f.directory, "TASK.md"), "- [x] done\n")
  await f.add('0s --progress-file TASK.md --until-checklist-complete --verify "npm test" check work --max-runs 2')
  await f.wake()
  assert.equal(f.prompts.length, 1, "unobserved verify must not pass by default")
  await f.complete()
  const job = (await f.state()).jobs[0]
  assert.equal(f.hooks.length, 1)
  assert.equal(f.hooks[0], "npm test")
  assert.equal(f.prompts.length, 1, "observed verify pass stops before another turn")
  assert.equal(job.enabled, false)
  assert.equal(job.pauseReason, "checklist-complete")
  assert.equal(job.lastVerifyCode, 0)
})

await test("progress-file without opt-in still follows existing finite or infinite semantics", async (f) => {
  await writeFile(path.join(f.directory, "TASK.md"), "- [x] all done\n")
  await f.add("0s --progress-file TASK.md task --max-runs 1")
  await f.wake()
  assert.equal(f.prompts.length, 1)
  assert.equal((await f.state()).jobs[0].untilChecklistComplete, false)
})

await test("native checklist flag requires explicit progress file and status reveals stop controls", async (f) => {
  const rejected = await f.add("0s --until-checklist-complete implement")
  assert.equal(rejected.accepted, false)
  assert.match(rejected.error, /--progress-file/)
  await writeFile(path.join(f.directory, "TASK.md"), "- [ ] todo\n")
  await f.add("0s --progress-file TASK.md --until-checklist-complete implement --max-runs 3")
  const status = await f.control("loop-status")
  assert.match(status.status.text, /checklist-stop:TASK\.md/)
  assert.match(status.status.text, /\/loop-stop/)
  assert.match(status.status.text, /\/loop-clear/)
})

await test("one durable prompt under concurrent idle notifications", async (f) => {
  assert.equal((await f.add("0s keep working --max-runs 2")).accepted, true)
  await Promise.all(Array.from({ length: 12 }, () => f.wake()))
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].delivery, "queue")
  assert.equal(f.prompts[0].metadata.opencode_loop_v2, true)
  await f.event("session", "idle")
  assert.equal(f.prompts.length, 1, "an unrelated terminal cannot finish an undelivered inbox")
  await f.complete()
  assert.equal(f.prompts.length, 2)
  await f.complete()
  const job = (await f.state()).jobs[0]
  assert.equal(job.runCount, 2)
  assert.equal(job.enabled, false)
  assert.equal(job.v2Run, undefined)
})

for (const order of ["compaction-first", "execution-first"]) {
  await test(`compaction barrier: ${order}`, async (f) => {
    await f.add('0s continue --max-runs 2 --verify "node verify.js"')
    await f.wake()
    await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
    await f.event("compaction", "started")
    await f.event("message", "updated", { role: "user", messageID: "core-marker" })
    const first = order === "compaction-first" ? ["compaction", "ended"] : ["session", "idle"]
    const second = order === "compaction-first" ? ["session", "idle"] : ["compaction", "ended"]
    await f.event(...first)
    assert.equal(f.prompts.length, 1)
    assert.equal(f.hooks.length, 0)
    await f.event(...second)
    assert.equal(f.hooks.length, 1)
    assert.equal(f.prompts.length, 2)
  })
}

await test("rejected or uncertain admission never charges a run or spins", async (f) => {
  await f.add("0s task --max-runs 1")
  await f.wake()
  const job = (await f.state()).jobs[0]
  assert.equal(job.runCount, 0)
  assert.equal(job.enabled, true)
  assert.equal(job.paused, true)
  assert.equal(job.pauseReason, "admission-uncertain")
  assert.ok(job.v2Run.id, "retain the identity of a potentially admitted request")
  await f.event("session", "idle")
  assert.equal((await f.state()).jobs[0].failureCount, 1)
}, { prompt: async () => { throw new Error("lost response") } })

await test("confirmed pending cancellation refunds only the unexecuted run", async (f) => {
  await f.add("0s task --max-runs 1")
  await f.wake()
  await f.control("loop-pause")
  await f.event("inbox", "cancelled", { inboxID: f.prompts[0].id })
  const job = (await f.state()).jobs[0]
  assert.equal(job.runCount, 0)
  assert.equal(job.enabled, true)
  assert.equal(job.paused, true)
  assert.equal(job.v2Run, undefined)
  await f.control("loop-resume")
  await f.wake()
  assert.equal(f.prompts.length, 2)
})

await test("foreground admission suppresses verification and continuation", async (f) => {
  await f.add('0s task --max-runs 1 --verify "node verify.js"')
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("foreground", "admitted")
  await f.event("session", "idle")
  assert.equal(f.hooks.length, 0)
  assert.equal(f.prompts.length, 1)
})

await test("soft timeout cannot abort native compaction", async (f) => {
  await f.add("0s task --max-runs 2 --timeout 10ms")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("compaction", "started")
  await f.tick(11)
  assert.equal((await f.state()).jobs[0].pauseReason, "timeout-waiting-for-host-boundary")
  await f.event("compaction", "ended")
  await f.event("session", "idle")
  assert.equal(f.prompts.length, 1)
})

await test("prompt and include files use the native prompt", async (f) => {
  await writeFile(path.join(f.directory, "instructions.md"), "UNIQUE_NATIVE_INSTRUCTIONS")
  await writeFile(path.join(f.directory, "progress.md"), "UNIQUE_NATIVE_CONTEXT")
  await f.add("0s task --prompt-file instructions.md --include-file progress.md --max-runs 1")
  await f.wake()
  assert.match(f.prompts[0].text, /UNIQUE_NATIVE_INSTRUCTIONS/)
  assert.match(f.prompts[0].text, /UNIQUE_NATIVE_CONTEXT/)
})

await test("watch baseline does not trigger until the file changes", async (f) => {
  await writeFile(path.join(f.directory, "progress.md"), "initial")
  await f.add("--watch progress.md task --max-runs 1")
  await f.wake()
  assert.equal(f.prompts.length, 0)
  await writeFile(path.join(f.directory, "progress.md"), "changed and longer")
  await f.tick(1000)
  assert.equal(f.prompts.length, 1)
})

await test("control state is not --until completion evidence", async (f) => {
  await f.add("0s task --until UNIQUE_COMPLETION_MARKER --max-runs 1")
  await f.wake()
  assert.equal(f.prompts.length, 1)
})

await test("stop-file is enforced before a future interval is due", async (f) => {
  await f.add("1h task --no-now --stop-file STOP")
  await writeFile(path.join(f.directory, "STOP"), "stop")
  await f.tick(1000)
  const job = (await f.state()).jobs[0]
  assert.equal(job.enabled, false)
  assert.equal(job.pauseReason, "stop-file")
  assert.equal(f.prompts.length, 0)
})

await test("maximum runtime is enforced without waiting for the next interval", async (f) => {
  await f.add("1h task --no-now --max-runtime 5s")
  await f.tick(5001)
  assert.equal((await f.state()).jobs[0].pauseReason, "max-runtime")
  assert.equal(f.prompts.length, 0)
})

await test("preflight failure does not consume a run", async (f) => {
  await f.add('0s task --preflight "node check.js" --max-runs 1')
  await f.wake()
  const job = (await f.state()).jobs[0]
  assert.equal(job.runCount, 0)
  assert.equal(job.pauseReason, "preflight-failed")
  assert.equal(f.prompts.length, 0)
}, { runShellCommand: async () => ({ code: 3, stdout: "", stderr: "not ready" }) })

await test("native slash command dispatch uses OpenCode 2 command and arguments fields", async (f) => {
  await f.add("0s --command /review --staged --max-runs 1")
  await f.wake()
  assert.equal(f.commands.length, 1)
  assert.equal(f.commands[0].command, "review")
  assert.equal(f.commands[0].arguments, "--staged")
  assert.equal("name" in f.commands[0], false)
  assert.equal("text" in f.commands[0], false)
})

await test("safe guard covers verification commands too", async (f) => {
  await f.add('0s task --safe --verify "git reset --hard" --max-runs 1')
  await f.wake()
  await f.complete()
  assert.equal(f.hooks.length, 0)
  assert.equal((await f.state()).jobs[0].pauseReason, "verification-failed")
})

await test("dry-run never invokes preflight, shell, or the native model", async (f) => {
  await f.add('0s --shell echo preview --dry-run --preflight "echo preflight" --git-checkpoint')
  const out = await f.wake()
  assert.equal(out.dryRun, true)
  assert.equal(f.prompts.length + f.shells.length + f.hooks.length, 0)
  assert.equal((await f.state()).jobs[0].runCount, 0)
})

await test("compaction cadence does not charge a logical run", async (f) => {
  await f.add("0s task --max-runs 2 --compact-every 1")
  await f.wake()
  await f.complete()
  assert.equal(f.compacts.length, 1)
  assert.equal((await f.state()).jobs[0].runCount, 1)
  await f.event("compaction", "started", { reason: "auto" })
  await f.event("compaction", "ended", { reason: "auto" })
  await f.event("session", "idle")
  assert.equal(f.prompts.length, 1, "an unrelated automatic compaction cannot settle a Loop request")
  await f.event("compaction", "started", { reason: "manual", inputID: f.compacts[0].id })
  await f.event("compaction", "ended", { reason: "manual" })
  await f.event("session", "idle")
  assert.equal(f.prompts.length, 2)
  assert.equal((await f.state()).jobs[0].runCount, 2)
})

await test("manual compaction needs delivered inbox and completed host boundary", async (f) => {
  await f.control("loop-compact", "0s --now --max-runs 1")
  await f.wake()
  assert.equal(f.compacts.length, 1)
  assert.equal(f.compacts[0].delivery, "queue")
  assert.ok(f.compacts[0].id)
  await f.event("compaction", "started", { reason: "manual", inputID: "a-different-compaction" })
  await f.event("compaction", "ended", { reason: "manual" })
  await f.event("session", "idle")
  assert.ok((await f.state()).jobs[0].v2Run, "a different compaction must not finish the scheduled request")
  await f.event("compaction", "started", { reason: "manual", inputID: f.compacts[0].id })
  await f.event("compaction", "ended", { reason: "manual" })
  await f.event("session", "idle")
  assert.equal((await f.state()).jobs[0].v2Run, undefined)
  assert.equal((await f.state()).jobs[0].runCount, 1)
})

await test("foreign host compaction failure cannot pause or consume a pending Loop compact", async (f) => {
  await f.control("loop-compact", "0s --now --max-runs 1")
  await f.wake()
  const jobID = f.compacts[0].id
  await f.event("compaction", "started", { reason: "manual", inputID: "another-user-input" })
  await f.event("compaction", "failed", {
    reason: "manual", inputID: "another-user-input",
    error: "Not our compaction",
  })
  await f.event("session", "idle")
  const waiting = (await f.state()).jobs[0]
  assert.equal(waiting.paused, false, "foreign compaction failure must not pause our pending operation")
  assert.ok(waiting.v2Run, "foreign event must not erase the pending compact request")
  assert.equal(waiting.runCount, 1, "a confirmed host admission is charged once; foreign failure cannot change its accounting")

  await f.event("compaction", "started", { reason: "manual", inputID: jobID })
  await f.event("compaction", "failed", {
    reason: "manual", inputID: jobID,
    error: "Summary did not match the template\nwith details",
  })
  const failed = (await f.state()).jobs[0]
  assert.equal(failed.paused, true)
  assert.match(failed.pauseReason, /^compaction-failed: Summary did not match the template/)
  assert.equal(failed.pauseReason.includes("\n"), false, "provider messages cannot inject log newlines")
  assert.equal(failed.v2Run, undefined, "confirmed owned host failure must release pending work")
  assert.equal(failed.runCount, 1, "a failed host compact preserves the one already-admitted logical run")
  await f.event("session", "idle")
  assert.equal((await f.state()).jobs[0].paused, true)
})

await test("unowned automatic host compaction failure leaves unrelated Loop jobs enabled", async (f) => {
  await f.add("every 1h delayed task --max-runs 1")
  await f.event("compaction", "started", { reason: "auto" })
  await f.event("compaction", "failed", { reason: "auto", error: "host model unavailable" })
  await f.event("session", "idle")
  const job = (await f.state()).jobs[0]
  assert.equal(job.paused, false)
  assert.equal(job.runCount, 0)
  assert.equal(job.v2Run, undefined)
})

await test("a failed delivered execution is paused and can be explicitly resumed", async (f) => {
  await f.add("0s task --max-runs 3")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("session", "error", { reason: "execution-failed" })
  assert.equal((await f.state()).jobs[0].paused, true)
  assert.equal((await f.state()).jobs[0].v2Run, undefined)
  await f.control("loop-resume")
  await f.wake()
  assert.equal(f.prompts.length, 2)
})

await test("--resume-on-failure retries a delivered failure after a backoff and respects --max-runs", async (f) => {
  const added = await f.add("10m task --resume-on-failure --max-runs 2")
  assert.equal(added.accepted, true)
  assert.equal(added.job.resumeOnFailure, true)
  assert.equal(added.job.action, "task")
  await f.wake()
  assert.equal(f.prompts.length, 1)
  assert.doesNotMatch(f.prompts[0].text, /--resume-on-failure/)

  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  assert.equal(f.prompts.length, 1, "a provider failure must not retry immediately")
  let job = (await f.state()).jobs[0]
  assert.equal(job.paused, false)
  assert.equal(job.v2Run, undefined)
  assert.equal(job.failureCount, 1)
  assert.equal(job.resumeFailures, 1)
  assert.equal(job.lastFinalization, "execution-failed", "the terminal receipt is preserved")
  assert.ok(job.lastTerminalAt > 0)

  await f.tick(5_000)
  assert.equal(f.prompts.length, 2, "retried once the backoff has elapsed, not on the 10m interval")
  job = (await f.state()).jobs[0]
  assert.equal(job.runCount, 2)
  assert.equal(job.retryNotBefore, undefined, "admission consumes the retry timestamp")

  await f.event("inbox", "delivered", { inboxID: f.prompts[1].id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  assert.equal(f.prompts.length, 2, "failure recovery must not exceed --max-runs")
  job = (await f.state()).jobs[0]
  assert.equal(job.paused, true, "the final failed run is paused for review, not silently disabled")
  assert.equal(job.pauseReason, "session.execution.failed")
  assert.equal(job.v2Run, undefined)
})

await test("--resume-on-failure backs off exponentially and stops after the default budget", async (f) => {
  let clock = 10_000
  const tick = (ms) => { clock += ms; return f.tick(ms) }
  await f.add("0s task --resume-on-failure")
  await f.wake()
  for (const [index, wait] of [5_000, 10_000, 20_000, 40_000].entries()) {
    await f.event("inbox", "delivered", { inboxID: f.prompts.at(-1).id })
    await f.event("session", "error", { reason: "session.execution.failed" })
    const job = (await f.state()).jobs[0]
    assert.equal(job.paused, false)
    assert.equal(job.resumeFailures, index + 1)
    assert.equal(job.retryNotBefore - clock, wait)
    const before = f.prompts.length
    await tick(wait)
    assert.equal(f.prompts.length, before + 1)
  }
  await f.event("inbox", "delivered", { inboxID: f.prompts.at(-1).id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 5, "unlimited --max-failures must still give a finite retry budget")
  assert.equal(job.paused, true)
  assert.equal(job.failureCount, 5)
  assert.equal(job.v2Run, undefined)

  await f.control("loop-resume")
  assert.equal((await f.state()).jobs[0].resumeFailures, 0, "an explicit resume restores the budget")
  await f.wake()
  assert.equal(f.prompts.length, 6)
})

await test("--resume-on-failure still pauses at --max-failures", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 3 --max-failures 1")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 1)
  assert.equal(job.paused, true)
  assert.equal(job.failureCount, 1)
  assert.equal(job.v2Run, undefined)
})

await test("a successful run resets the consecutive failure budget", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 5")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  assert.equal((await f.state()).jobs[0].resumeFailures, 1)
  await f.tick(5_000)
  assert.equal(f.prompts.length, 2)
  await f.complete()
  const job = (await f.state()).jobs[0]
  assert.equal(job.resumeFailures, 0)
  assert.equal(job.failureCount, 1, "the lifetime failure count is not rewritten")
})

await test("--resume-on-failure does not retry an interrupted execution", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 3")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("session", "error", { reason: "session.execution.interrupted" })
  assert.equal(f.prompts.length, 1)
  assert.equal((await f.state()).jobs[0].paused, true)
})

await test("--resume-on-failure does not retry a compaction run", async (f) => {
  await f.control("loop-compact", "0s --now --max-runs 3 --resume-on-failure")
  await f.wake()
  assert.equal(f.compacts.length, 1)
  await f.event("inbox", "delivered", { inboxID: f.compacts[0].id })
  await f.event("session", "error", { reason: "session.execution.failed" })
  const job = (await f.state()).jobs[0]
  assert.equal(f.compacts.length, 1)
  assert.equal(f.prompts.length, 0)
  assert.equal(job.paused, true)
  assert.equal(job.retryNotBefore, undefined)
})

await test("--resume-on-failure does not retry a foreground-interrupted run", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 3")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.event("foreground", "admitted")
  await f.event("session", "error", { reason: "session.execution.failed" })
  assert.equal(f.prompts.length, 1)
  assert.equal((await f.state()).jobs[0].retryNotBefore, undefined)
})

await test("--resume-on-failure preserves a concurrent pause", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 3")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  await f.control("loop-pause")
  await f.event("session", "error", { reason: "session.execution.failed" })
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 1)
  assert.equal(job.paused, true)
  assert.equal(job.pauseReason, "user-paused")
  assert.equal(job.failureCount, 0, "a late failure cannot be double-counted over a user pause")
  assert.equal(job.retryNotBefore, undefined)
  assert.equal(job.v2Run, undefined)
})

await test("a late failure cannot release or resume a newer reservation", async (f) => {
  await f.add("0s task --resume-on-failure --max-runs 3")
  await f.wake()
  await f.event("inbox", "delivered", { inboxID: f.prompts[0].id })
  // Another owner replaced the reservation after this runtime's run was admitted.
  const state = await f.state()
  state.jobs[0].v2Run = { ...state.jobs[0].v2Run, id: "msg_loop_newer_owner" }
  assert.ok(await writeState(f.directory, f.scope.sessionID, state))
  const handled = await f.event("session", "error", { reason: "session.execution.failed" })
  assert.equal(handled.reason, "pause-conflict", "a stale failure must not take the failure-resume path")
  const job = (await f.state()).jobs[0]
  assert.equal(f.prompts.length, 1)
  assert.equal(job.v2Run?.id, "msg_loop_newer_owner", "the newer reservation must not be released")
  assert.equal(job.paused, false)
  assert.equal(job.retryNotBefore, undefined)
  assert.equal(job.resumeFailures, undefined)
})

await test("branch failure cannot run on the wrong branch", async (f) => {
  await f.add("0s task --branch native-loop-test --max-runs 1")
  await f.wake()
  assert.equal(f.prompts.length, 0)
  assert.equal((await f.state()).jobs[0].pauseReason, "branch-unavailable")
})

{
  let resolveBuild, started
  const building = new Promise((resolve) => { started = resolve })
  const gate = new Promise((resolve) => { resolveBuild = resolve })
  await test("foreground admission during file preparation prevents dispatch", async (f) => {
    await f.add("0s task --max-runs 1")
    const pending = f.wake()
    await building
    await f.event("foreground", "admitted")
    resolveBuild()
    await pending
    assert.equal(f.prompts.length, 0)
    assert.equal((await f.state()).jobs[0].runCount, 0)
  }, { workspace: { untilReached: async () => false, buildPrompt: async () => { started(); await gate; return "prepared" }, createCheckpoint: async () => {} } })
}

{
  const raw = { id: "event-native-duplicate", type: "session.inbox.delivered", location: { directory: "/workspace" }, data: { sessionID: "ses-native", inboxID: "msg-native" } }
  assert.equal(normalizeOpenCode2NativeEvent(raw).inboxID, "msg-native")
  let count = 0
  const bridge = createOpenCode2EventBridge({ directory: "/workspace", onEvent: async () => { count++ } })
  await bridge.dispatch(raw)
  await bridge.dispatch(raw)
  assert.equal(count, 1)
  await bridge.dispose()
  cases++
  console.log(`ok ${cases}: duplicate native event IDs are processed once`)
}
console.log(`Native OpenCode 2 safety: ${cases} scenarios passed`)
