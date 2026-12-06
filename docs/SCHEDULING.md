# OpenCode Loop scheduling semantics

Loop is an **idle-safe continuation and scheduling layer**. It is not intended to stack model turns while OpenCode is already working.

The key rule is simple:

> A job may become **due** because of idle state, a timer, a watch trigger, or `/loop-now`, but a prompt/command/shell action is dispatched only when the session is safe to use.

That means a timer expiring does **not** imply a second assistant turn is injected on top of a busy turn. Due work waits for idle.

## The four useful forms

### 1. Continue forever whenever the assistant stops

```text
/loop continue
```

or:

```text
/loop devam et
```

or explicitly:

```text
/loop idle continue
```

This is the normal Claude Code-style continuation loop.

Semantics:

- schedule mode: `idle`
- first run: next safe idle boundary
- later runs: every later safe idle boundary
- run limit: unlimited unless `--max-runs` / `--max-runtime` is supplied
- overlap: disabled by default

If the assistant finishes a turn, Loop sends the prompt again. If that next turn finishes, Loop sends it again, and so on until the job is paused/stopped, a configured limit is reached, or the host/session goes away.

Short continuation prompts such as `continue`, `keep going`, and `devam et` receive extra project-continuation guidance. The agent is told to treat the turn as continuation of the existing conversation/repository, inspect relevant files/TODO/progress/git state as needed, choose the next unfinished step, and avoid redoing completed work.

**Plain `/loop devam et` is intentionally infinite.** A model saying "done" does not silently change that contract.

`--progress-file TASK.md` is **context only**, even if it contains Markdown checkboxes. Marking all `- [ ]` lines as `- [x]` does not implicitly stop an idle job. The [Reddit checklist report](https://www.reddit.com/r/opencode/comments/1vzchjo/i_need_help_with_opencode/) is tracked in [#174](https://github.com/ByBrawe/opencode-loop/issues/174); opt-in checklist-completion stopping was introduced in **0.6.9** and is included in 0.6.10; use `--until-checklist-complete` explicitly. For unattended jobs, configure `--until`, `--stop-file`, `--max-runs` or `--max-runtime`. Asking the model to type `/loop-clear` in its chat response does not invoke the host command; use a real native `/loop-stop` or `/loop-clear` command. See [#175](https://github.com/ByBrawe/opencode-loop/issues/175).

If you explicitly want **continue until the project is actually done**, say so:

```text
/loop devam et bitene kadar devam tamamen projeyi bitir
```

In the legacy V1 continuation path, the natural-language completion heuristic adds two safeguards:

- before declaring terminal completion, the agent is instructed to perform a fresh verification pass;
- Loop auto-pauses only after **two consecutive current assistant turns** both say the project/work is complete **and** that no work remains. A reply that names a next/remaining task resets the terminal signal.

This avoids post-completion spam without weakening the deliberately infinite `/loop devam et` form.

In V1, plain continuation also has one fail-safe for a different terminal condition: if two consecutive current assistant turns explicitly report that autonomous work is waiting for user approval, access, credentials, or another user action, Loop pauses instead of polling the same external dependency forever. A reply that names concrete autonomous next work clears that waiting-user streak. Resume explicitly after supplying the required user-side action.

For a real project, a stronger version is:

```text
/loop --safe --ask-never --progress-file progress.md devam et
```

Initialize the progress file first if needed:

```text
/loop-init
```

### 2. Repeat every N minutes

```text
/loop every 5m continue the project
```

Semantics:

- schedule mode: `interval`
- first run: after 5 minutes
- later runs: every 5 minutes according to the Loop due clock
- if due while OpenCode is busy: wait until idle, then run once
- missed busy intervals are not intentionally stacked into multiple prompts

Use this when you really mean a recurring timer.

You can still use the older compact form:

```text
/loop 5m continue the project
```

For backward compatibility, the compact form starts on the next safe idle boundary and then uses the 5-minute interval. To delay the first legacy-form run, use:

```text
/loop 5m --no-now continue the project
```

The explicit `every 5m` form is recommended because its first-run behavior is obvious.

### 3. Do something once after a delay

```text
/loop after 5m continue once
```

Alias:

```text
/loop in 5m continue once
```

Semantics:

- schedule mode: `once`
- first/only due time: 5 minutes after creation
- dispatch: only when the session is idle
- run limit: one

If the five minutes expire while a model/tool/subtask is still running, the one-shot job waits. It does not interrupt the active turn.

The legacy equivalent is roughly:

```text
/loop 5m --no-now --max-runs 1 continue once
```

### 4. Run when a watched path changes

```text
/loop --watch progress.md inspect the new progress and continue
```

Watch jobs remain dormant until their watch condition is triggered, then use the same idle-safe dispatch path.

## Schedule truth table

| Command | Mode | First dispatch | Repeats? |
|---|---|---|---|
| `/loop continue` | idle | next safe idle | yes, every idle |
| `/loop idle continue` | idle | next safe idle | yes, every idle |
| `/loop every 5m continue` | interval | after 5m, then first safe idle | yes |
| `/loop after 5m continue` | once | after 5m, then first safe idle | no |
| `/loop in 5m continue` | once | after 5m, then first safe idle | no |
| `/loop 5m continue` | legacy interval | next safe idle | yes |
| `/loop 5m --no-now continue` | legacy interval | after 5m, then first safe idle | yes |
| `/loop 0s continue` | legacy idle | next safe idle | yes, every idle |

## What “idle-safe” means

Before dispatching a Loop-owned turn, the runtime checks:

1. no Loop run is already being dispatched for the session;
2. OpenCode is not reporting a live running or retrying turn that still owns the session;
3. no active tool call is known for the session;
4. no busy descendant/subtask session is known;
5. `noOverlap` / active-run guards allow another turn;
6. the job is still enabled, unpaused, and within its configured limits.

If any of those checks fail, the job remains due and Loop retries later.

## Network/provider outage recovery

The retry/refund/watchdog details below describe the legacy V1 path. Native V2 uses host-owned inbox and execution boundaries; uncertain admission retains its reservation and pauses for inspection rather than replaying the operation.

A provider/network outage is different from an ordinary stale `busy` acknowledgement.

When OpenCode reports:

```text
session.status = retry
```

Loop treats the host as the current turn owner. It does **not** age that status into `idle`, and it does not inject another prompt on top of the retrying request.

Likewise, if `session.status()` itself cannot be read because the network is down, Loop fails closed as busy/unknown rather than assuming idle.

For Loop-owned turns:

- transient errors such as `fetch failed`, connection loss/reset, DNS/transient socket failures, request timeouts, 429, and retryable 5xx/provider-unavailable errors are classified as infrastructure failures;
- a failed infrastructure attempt does **not** consume the logical `runCount` or ordinary `failureCount`;
- if that failed attempt had temporarily reached `--max-runs`, the job is re-enabled after the refund;
- retries use exponential backoff (5s, 10s, 20s, 40s, capped at 60s);
- if an explicit OpenCode `retry` remains stuck for 2 minutes, Loop aborts only the **Loop-owned active turn**, refunds that logical run, and returns it to backoff scheduling.

The watchdog never aborts an unrelated foreground/user retry when no Loop-owned active run exists.

Useful log events include:

```text
network-dispatch-error
network-action-error
provider-retry-recovery
```

This makes an outage visible without converting it into either a dead job or overlapping autonomous turns.

## Stale `busy` recovery

Some OpenCode TUI builds can leave `session.status` at `busy` after a plugin command acknowledgement even though the assistant message is already completed. This can otherwise produce the classic symptom:

```text
Loop added
runCount = 0
lastRunAt = 0
```

The runtime cross-checks stale `busy` with the chronological session tail **before the first Loop run too**.

Recovery is conservative:

- latest assistant tail has a real completion timestamp -> stale `busy` may be recovered to idle;
- latest assistant tail is unfinished -> remain busy;
- latest message is user/non-assistant -> remain busy;
- active tool or busy child session -> remain busy;
- unknown completion -> remain busy;
- provider `retry` -> **never** use stale-busy age recovery; wait for host completion/idle or the Loop-owned retry watchdog;
- status API read failed -> remain conservative; do not infer idle.

A stale-busy recovery is written to `loop.log` as:

```text
status-message-idle-recovery
```

## Busy deferral logging

When a due job cannot run because the session is still busy, Loop emits throttled diagnostics instead of silently leaving only the original `add` line.

Typical event:

```text
deferred reason=session-busy source=due
```

The log is throttled so a 5-second busy retry does not flood `loop.log`.

Inspect recent events with:

```text
/loop-logs
```

## `/loop-status`

Status separates the schedule definition from its current state.

Examples:

```text
schedule=every idle | state=waiting for idle
schedule=every 5m, first after 5m | state=due in 3m
schedule=once after 5m | state=due; waiting for idle
```

This distinction is important: **due** is a timing fact; **waiting for idle/retry** is an admission/safety fact.

## `/loop-doctor` and session-bound jobs

Normal plugin Loop jobs are session-bound and persist under:

```text
.opencode/opencode-loop/<session-id>.json
```

The state directory is created with a `.gitignore` containing an explanatory comment and `*`, so session state, logs, and checkpoints stay out of the repository automatically. An existing `.gitignore` is never overwritten.

Starting a new OpenCode session does not move old Loop jobs into the new session.

`/loop-doctor` reports:

- current session ID;
- number of current-session jobs;
- whether a dedicated `/goal` state is detected for the same session;
- other persisted session state files that still contain enabled jobs;
- how many of those jobs have never run.

This makes an old enabled job visible instead of looking like the current session mysteriously lost it.

For work that must keep running after the TUI/session closes, use `opencode-loopd`; the normal plugin scheduler is intentionally session-bound.

## Goal coexistence

OpenCode 2.2.1+ has built-in `/goal`; ByBrawe Goal 1.3.50 separately registers `/goalx`. Neither is a Loop installation dependency.

Use separate sessions for concurrent autonomous workflows. V2 checks the native Goal RPC and dedicated Goal reservation before starting work; unavailable ownership fails closed. Pausing a Goal does not necessarily release its reservation. The V1-only `--allow-goal-overlap` escape hatch is rejected by native V2. Use the actual host-native control commands of the owning workflow; never rely on assistant text as a control invocation.

## Recommended “understand this project and keep going” workflow

For an unfamiliar repository:

```text
/loop-init
```

Then:

```text
/loop --safe --ask-never --progress-file progress.md Understand the existing project architecture and current state first. Inspect the relevant source, tests, docs, TODOs, git status, and recent work. Record the useful state in progress.md, choose the next unfinished safe improvement, implement it, verify it, update progress.md, and continue from there on later idle turns.
```

After the project state is established, a short continuation loop is enough:

```text
/loop --safe --ask-never --progress-file progress.md devam et
```

Because `devam et` is recognized as continuation shorthand, later turns are instructed to resume the existing project rather than start a new interpretation from scratch.

If the desired contract is to stop when the project is demonstrably complete, make that explicit instead:

```text
/loop --safe --ask-never --progress-file progress.md devam et bitene kadar; projeyi bitir
```

## Opt-in checklist completion guard (0.6.9)

Native Loop 0.6.9 and later provide `--until-checklist-complete` when `--progress-file` names the user-owned project Markdown checklist:

```text
/loop --progress-file TASK.md --until-checklist-complete --verify "npm test" finish remaining tasks
```

`--progress-file` **alone** is not a completion condition, and ordinary idle loops remain intentionally unlimited. With the opt-in flag, the host checks real Markdown task boxes on safe idle/admission boundaries, ignoring quoted and code-fenced examples. At least one task must exist, and every task must be `[x]`/`[X]`. Current main also recognizes numbered task markers (`1.` and `1)`) and treats an unclosed comment or fence as unavailable rather than complete. This is a bounded checklist reader, not a full Markdown renderer. If `--verify` is configured, a successful host-observed verification must match the current checklist content digest. Missing, unsafe, unreadable, control-plane or oversized files pause instead of claiming success. See [#174](https://github.com/ByBrawe/opencode-loop/issues/174).

Users can stop any job directly with `/loop-stop` or `/loop-clear`. An assistant simply printing those strings in chat does **not** execute the host-native slash command; see [#175](https://github.com/ByBrawe/opencode-loop/issues/175).

This feature is **not in npm 0.6.8**. The documented 0.6.10 release includes it; unreleased main hardening requires separate verification.

## Stopping and limits

Idle loops are intentionally unlimited by default. Bound them when needed:

```text
/loop --max-runs 20 continue
/loop --max-runtime 6h continue
/loop every 5m --max-failures 3 continue
```

Control commands:

```text
/loop-pause
/loop-resume
/loop-stop
/loop-clear
/loop-now
```

`/loop-now` marks a job due immediately but still uses the idle-safe scheduler; it does not re-enter the model from inside the control-command hook.

### Configured command timeout cleanup (current main, unreleased)

The shared local process runner used by legacy and native Loop preflight, verification, postrun and Git commands now attempts to stop the command's own process tree on timeout. POSIX children run in a separate process group and escalation is awaited even if the parent exits first. Windows uses a five-second watchdog around `taskkill /T /F`, a direct-child fallback on failure, and a short drain window. Timeout remains a failed result (124); uncertain cleanup is reported in stderr. This is not a sandbox or proof that descendants which escape the process group have stopped. The runner still waits for the child's close event, so an escaped descendant retaining its pipes can delay the result. These changes do not abort OpenCode sessions. Real Windows and SDK validation remain pending.

Native branch preparation rechecks the reservation before and after each Git command and before recording a branch failure. The common branch helper does not attempt `git switch -c` after a timeout, truncated output or failed spawn. A normal missing-branch failure can still trigger the existing single create attempt. This does not cancel a Git operation already in flight or add native reservation semantics to the legacy executor.

### Opt-in native prompt failure recovery (unreleased)

**Native failure recovery (unreleased, PR [#199](https://github.com/ByBrawe/opencode-loop/pull/199)):** `/loop 0s continue --resume-on-failure --max-runs 10` opts in to retrying a delivered, owned native prompt after `session.execution.failed`. Retries wait 5s, 10s, 20s and 40s by default, with a 5-minute cap when a larger `--max-failures` is explicitly configured. The fifth consecutive failure pauses by default; run limits still apply. An explicit `/loop-resume` resets the retry budget. Interruptions, shell/compaction/command failures and uncertain admissions do not auto-replay. A known native authentication, permission, quota/budget or permanent provider error also pauses the owned job, even with the flag enabled. Automatic retries also honor a valid native provider retry-after delay of up to 15 minutes, even when longer than local backoff. An invalid or longer delay pauses for review. Explicit manual run-now/resume remains a user decision. Older/unknown failure envelopes keep the existing opt-in bounded retry behavior; a fixed category, not the provider response body, is recorded in the pause reason. A failure during a pending host compaction, during owned background work, or after finalization has started is ambiguous and pauses instead of automatically replaying the prompt. Invalid persisted retry counters/budgets are also ineligible for replay. Cadence compaction preserves the pending retry, manual run-now request and watch trigger until the actual scheduled action is admitted. The flag is rejected when creating a non-prompt job. The legacy V1 plugin parser rejects the option; the standalone daemon does not support this native retry flag. The flag does not alter Goal ownership or bypass admission checks. Rebuild and verify against a real host before publishing. Thanks to [@Cyxo](https://github.com/Cyxo) for the contribution.

### Native display messages and model context (current main)

Current-main report isolation (#179): native display messages from `/loop-status`, `/loop-help`, `/loop-doctor`, `/loop-logs` and other local reports retain `resume:false` and a dedicated display metadata tag. Where the public request hooks expose that metadata, Loop removes only its tagged text-only user messages from primary, compaction, generation and title request projections, while retaining a non-report user boundary. It never removes Goal/GoalX metadata, ordinary Loop work, attachments or the stored transcript. Older hosts without request metadata remain unchanged; previously stored reports, opaque provider replay windows and report-only requests are not guaranteed isolated. Reports may still wait in the native inbox. Prefer the read-only sidebar/status RPC when no model-context side effects are acceptable. Real-host verification of this capability is required before claiming full context isolation.

### Companion ownership observation (current main)

Companion reservation reads now require an unchanged canonical workspace, storage directory chain and observed shard identity. Only an initially absent path under unchanged ancestors is treated as absent. Built-in Goal releases ownership only on null or a complete response with nonblank identity/objective/boot and valid nonnegative counters/timestamp. This is a read-only check, not an atomic cross-plugin transaction with native Goal.

Native compaction observation now retains the raw auto/manual reason and inputID across weaker generic hook notifications. Explicitly mismatched terminal events leave the active boundary intact. OpenCode 2.0.22 and 2.4.4 do not expose inputID on compaction.ended or generic execution terminals, so identical-reason events without an ID cannot be uniquely correlated. This is not a guarantee against all host event reordering.
