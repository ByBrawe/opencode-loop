import { realpath as companionRealpath } from "node:fs/promises";
import { constants as stateFsConstants } from "node:fs";
import { hostname as loopOwnerHostname } from "node:os";
import { createHash as goalLeaseHash } from "node:crypto";
// @bun
var __esm = (fn, res, err) => () => {
  if (fn)
    try {
      res = fn(fn = 0);
    } catch (e) {
      err = [e];
    }
  if (err)
    throw err[0];
  return res;
};

// src/source/core/args.js
function now() {
  return Date.now();
}
function safeID(value) {
  return String(value || "job").replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "job";
}
function parseDuration(value) {
  const input = String(value || "").trim();
  if (input === "0")
    return 0;
  const match = input.match(/^(\d+)\s*(ms|s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/i);
  if (!match)
    return null;
  const amount = Number.parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount < 0)
    return null;
  if (unit === "ms")
    return amount;
  if (unit.startsWith("s"))
    return amount * 1000;
  if (unit.startsWith("m"))
    return amount * 60000;
  if (unit.startsWith("h"))
    return amount * 3600000;
  if (unit.startsWith("d"))
    return amount * 86400000;
  return null;
}
function durationToText(ms) {
  if (ms === 0)
    return "every idle";
  if (!Number.isFinite(ms))
    return "unknown";
  if (ms % 86400000 === 0)
    return `${ms / 86400000}d`;
  if (ms % 3600000 === 0)
    return `${ms / 3600000}h`;
  if (ms % 60000 === 0)
    return `${ms / 60000}m`;
  if (ms % 1000 === 0)
    return `${ms / 1000}s`;
  return `${ms}ms`;
}
function splitFirst(input) {
  const match = String(input || "").trim().match(/^(\S+)\s*([\s\S]*)$/);
  if (!match)
    return ["", ""];
  return [match[1], (match[2] || "").trim()];
}
function stripOuterQuotes(value) {
  const input = String(value || "").trim();
  if (input.startsWith('"') && input.endsWith('"') || input.startsWith("'") && input.endsWith("'")) {
    return input.slice(1, -1);
  }
  return input;
}
function escapeRegExp(value) {
  return String(value).replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
}
function takeFlag(rest, flag) {
  const pattern = new RegExp(`(^|\\s)${escapeRegExp(flag)}(?=\\s|$)`, "i");
  const found = pattern.test(rest);
  return [found, rest.replace(pattern, " ").replace(/\s+/g, " ").trim()];
}
function takeFlagValue(rest, flag) {
  const pattern = new RegExp(`(^|\\s)${escapeRegExp(flag)}\\s+(?:"([^"]*)"|'([^']*)'|(\\S+))`, "i");
  const match = rest.match(pattern);
  if (!match)
    return [undefined, rest];
  const value = match[2] ?? match[3] ?? match[4];
  return [value, rest.replace(pattern, " ").replace(/\s+/g, " ").trim()];
}
function takeAllFlagValues(rest, flag) {
  const values = [];
  let current = rest;
  while (true) {
    const [value, next] = takeFlagValue(current, flag);
    if (value === undefined)
      return [values, current];
    values.push(value);
    current = next;
  }
}
function parsePositiveInt(value, fallback = 0) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function parseNonNegativeInt(value, fallback = 0) {
  const parsed = Number.parseInt(String(value || ""), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
function parseCompactEvery(value) {
  const duration = parseDuration(value);
  if (duration !== null)
    return { compactEveryMs: duration };
  const runs = parsePositiveInt(value, 0);
  return runs > 0 ? { compactEveryRuns: runs } : {};
}
function parseLoopArgs(raw, defaults = {}, nativeFailureResume = false) {
  let input = stripOuterQuotes(String(raw || "").trim());
  let first = "";
  let rest = input;
  let intervalMs = defaults.intervalMs ?? null;
  if (!input && defaults.action) {
    rest = defaults.action;
  } else {
    [first, rest] = splitFirst(input);
    if (first === "--watch") {
      intervalMs = defaults.intervalMs ?? 0;
      rest = input;
    } else if (first) {
      const parsedDuration = parseDuration(first);
      if (parsedDuration !== null)
        intervalMs = parsedDuration;
      else if (intervalMs === null)
        return { ok: false, error: "Usage: /loop 0s <prompt> | /loop 5m <prompt> | /loop-goal <objective> | /loop-command 200m /compact | /loop-shell 10m npm test | /loop --watch progress.md <prompt>" };
      else
        rest = input;
    }
  }
  if (intervalMs === null)
    intervalMs = 0;
  const job = {
    id: `${now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`,
    name: defaults.name,
    action: defaults.action || "",
    kind: defaults.kind || undefined,
    intervalMs,
    immediate: defaults.immediate ?? true,
    maxRuns: defaults.maxRuns ?? 0,
    maxRuntimeMs: defaults.maxRuntimeMs ?? 0,
    maxFailures: defaults.maxFailures ?? 0,
    timeoutMs: defaults.timeoutMs ?? 0,
    until: defaults.until,
    stopFile: defaults.stopFile,
    progressFile: defaults.progressFile,
    untilChecklistComplete: defaults.untilChecklistComplete ?? false,
    promptFile: defaults.promptFile,
    includeFiles: Array.isArray(defaults.includeFiles) ? [...defaults.includeFiles] : [],
    watchPaths: Array.isArray(defaults.watchPaths) ? [...defaults.watchPaths] : [],
    compactEveryRuns: defaults.compactEveryRuns ?? 0,
    compactEveryMs: defaults.compactEveryMs ?? 0,
    testCommand: defaults.testCommand,
    verifyCommand: defaults.verifyCommand,
    preflightCommand: defaults.preflightCommand,
    postrunCommand: defaults.postrunCommand,
    notifyCommand: defaults.notifyCommand,
    branch: defaults.branch,
    branchDone: false,
    goalStatus: defaults.goalStatus,
    goalFile: defaults.goalFile,
    goalAcceptance: Array.isArray(defaults.goalAcceptance) ? [...defaults.goalAcceptance] : [],
    goalChecks: Array.isArray(defaults.goalChecks) ? [...defaults.goalChecks] : [],
    goalCompleteWhenChecksPass: defaults.goalCompleteWhenChecksPass ?? false,
    goalRequireEvidence: defaults.goalRequireEvidence,
    goalRequireChecksPass: defaults.goalRequireChecksPass,
    goalEvidenceFile: defaults.goalEvidenceFile,
    goalSummary: defaults.goalSummary || "",
    goalEvidence: defaults.goalEvidence || "",
    goalBlockedReason: defaults.goalBlockedReason || "",
    goalProgress: Array.isArray(defaults.goalProgress) ? [...defaults.goalProgress] : [],
    maxNoProgress: defaults.maxNoProgress,
    noProgressCount: defaults.noProgressCount ?? 0,
    lastProgressAt: defaults.lastProgressAt ?? 0,
    noOverlap: defaults.noOverlap ?? true,
    safe: defaults.safe ?? false,
    quiet: defaults.quiet ?? false,
    askNever: defaults.askNever ?? false,
    pauseOnVerifyFail: defaults.pauseOnVerifyFail ?? false,
    gitCheckpoint: defaults.gitCheckpoint ?? false,
    checkpointOnly: defaults.checkpointOnly ?? false,
    dryRun: defaults.dryRun ?? false,
    multi: defaults.multi ?? false,
    batch: defaults.batch ?? 0,
    runCount: 0,
    failureCount: 0,
    lastRunAt: 0,
    lastCompactAt: 0,
    lastCompactRunCount: 0,
    watchSnapshot: {},
    watchTriggered: false,
    createdAt: new Date().toISOString(),
    enabled: true,
    paused: false,
    resumeOnFailure: defaults.resumeOnFailure ?? false
  };
  let found;
  let value;
  [found, rest] = takeFlag(rest, "--no-now");
  if (found)
    job.immediate = false;
  [found, rest] = takeFlag(rest, "--now");
  if (found)
    job.immediate = true;
  [found, rest] = takeFlag(rest, "--no-overlap");
  if (found)
    job.noOverlap = true;
  [found, rest] = takeFlag(rest, "--allow-overlap");
  if (found)
    job.noOverlap = false;
  [found, rest] = takeFlag(rest, "--safe");
  if (found)
    job.safe = true;
  [found, rest] = takeFlag(rest, "--quiet");
  if (found)
    job.quiet = true;
  [found, rest] = takeFlag(rest, "--ask-never");
  if (found)
    job.askNever = true;
  [found, rest] = takeFlag(rest, "--git-checkpoint");
  if (found)
    job.gitCheckpoint = true;
  [found, rest] = takeFlag(rest, "--checkpoint-only");
  if (found)
    job.checkpointOnly = true;
  [found, rest] = takeFlag(rest, "--pause-on-verify-fail");
  if (found)
    job.pauseOnVerifyFail = true;
  [found, rest] = takeFlag(rest, "--resume-on-failure");
  if (found)
    job.resumeOnFailure = true;
  if (job.resumeOnFailure && !nativeFailureResume)
    return { ok: false, error: "--resume-on-failure requires the native OpenCode 2 Loop runtime." };
  [found, rest] = takeFlag(rest, "--until-checklist-complete");
  if (found)
    job.untilChecklistComplete = true;
  [found, rest] = takeFlag(rest, "--dry-run");
  if (found)
    job.dryRun = true;
  [found, rest] = takeFlag(rest, "--multi");
  if (found)
    job.multi = true;
  [found, rest] = takeFlag(rest, "--replace");
  if (found)
    job.multi = false;
  [found, rest] = takeFlag(rest, "--prompt");
  if (found)
    job.kind = "prompt";
  [found, rest] = takeFlag(rest, "--ask");
  if (found)
    job.kind = "prompt";
  [found, rest] = takeFlag(rest, "--command");
  if (found)
    job.kind = "command";
  [found, rest] = takeFlag(rest, "--cmd");
  if (found)
    job.kind = "command";
  [found, rest] = takeFlag(rest, "--slash");
  if (found)
    job.kind = "command";
  [found, rest] = takeFlag(rest, "--shell");
  if (found)
    job.kind = "shell";
  [found, rest] = takeFlag(rest, "--compact");
  if (found)
    job.kind = "compact";
  [found, rest] = takeFlag(rest, "--goal");
  if (found)
    job.kind = "goal";
  [found, rest] = takeFlag(rest, "--complete-when-checks-pass");
  if (found)
    job.goalCompleteWhenChecksPass = true;
  [found, rest] = takeFlag(rest, "--no-complete-when-checks-pass");
  if (found)
    job.goalCompleteWhenChecksPass = false;
  [found, rest] = takeFlag(rest, "--require-evidence");
  if (found)
    job.goalRequireEvidence = true;
  [found, rest] = takeFlag(rest, "--allow-weak-evidence");
  if (found)
    job.goalRequireEvidence = false;
  [found, rest] = takeFlag(rest, "--require-checks-pass");
  if (found)
    job.goalRequireChecksPass = true;
  [found, rest] = takeFlag(rest, "--allow-complete-without-checks");
  if (found)
    job.goalRequireChecksPass = false;
  [found, rest] = takeFlag(rest, "--allow-complete-with-failing-checks");
  if (found)
    job.goalRequireChecksPass = false;
  [value, rest] = takeFlagValue(rest, "--name");
  if (value !== undefined)
    job.name = value.trim();
  [value, rest] = takeFlagValue(rest, "--max-runs");
  if (value !== undefined)
    job.maxRuns = parsePositiveInt(value, 0);
  [value, rest] = takeFlagValue(rest, "--max-turns");
  if (value !== undefined)
    job.maxRuns = parsePositiveInt(value, 0);
  [value, rest] = takeFlagValue(rest, "--max-no-progress");
  if (value !== undefined)
    job.maxNoProgress = parseNonNegativeInt(value, DEFAULT_GOAL_MAX_NO_PROGRESS);
  [value, rest] = takeFlagValue(rest, "--timeout");
  if (value !== undefined)
    job.timeoutMs = parseDuration(value) ?? 0;
  [value, rest] = takeFlagValue(rest, "--max-runtime");
  if (value !== undefined)
    job.maxRuntimeMs = parseDuration(value) ?? 0;
  [value, rest] = takeFlagValue(rest, "--max-failures");
  if (value !== undefined)
    job.maxFailures = parsePositiveInt(value, 0);
  [value, rest] = takeFlagValue(rest, "--until");
  if (value !== undefined)
    job.until = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--stop-file");
  if (value !== undefined)
    job.stopFile = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--progress-file");
  if (value !== undefined)
    job.progressFile = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--prompt-file");
  if (value !== undefined)
    job.promptFile = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--goal-file");
  if (value !== undefined)
    job.goalFile = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--evidence-file");
  if (value !== undefined)
    job.goalEvidenceFile = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--test");
  if (value !== undefined)
    job.testCommand = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--verify");
  if (value !== undefined)
    job.verifyCommand = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--preflight");
  if (value !== undefined)
    job.preflightCommand = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--postrun");
  if (value !== undefined)
    job.postrunCommand = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--notify");
  if (value !== undefined)
    job.notifyCommand = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--branch");
  if (value !== undefined)
    job.branch = stripOuterQuotes(value);
  [value, rest] = takeFlagValue(rest, "--batch");
  if (value !== undefined)
    job.batch = parsePositiveInt(value, 0);
  [value, rest] = takeFlagValue(rest, "--compact-every");
  if (value !== undefined)
    Object.assign(job, parseCompactEvery(value));
  const watch = takeAllFlagValues(rest, "--watch");
  job.watchPaths.push(...watch[0].map(stripOuterQuotes).filter(Boolean));
  rest = watch[1];
  const includes = takeAllFlagValues(rest, "--include-file");
  job.includeFiles.push(...includes[0].map(stripOuterQuotes).filter(Boolean));
  rest = includes[1];
  const acceptances = takeAllFlagValues(rest, "--acceptance");
  job.goalAcceptance.push(...acceptances[0].map(stripOuterQuotes).filter(Boolean));
  rest = acceptances[1];
  const success = takeAllFlagValues(rest, "--success");
  job.goalAcceptance.push(...success[0].map(stripOuterQuotes).filter(Boolean));
  rest = success[1];
  const checks = takeAllFlagValues(rest, "--check");
  job.goalChecks.push(...checks[0].map(stripOuterQuotes).filter(Boolean));
  rest = checks[1];
  job.action = stripOuterQuotes(rest || job.action || "");
  job.watchPaths = [...new Set(job.watchPaths)];
  job.includeFiles = [...new Set(job.includeFiles)];
  job.goalAcceptance = [...new Set(job.goalAcceptance || [])];
  job.goalChecks = [...new Set(job.goalChecks || [])];
  if (String(job.kind || "").toLowerCase() === "goal") {
    job.name = job.name || "goal";
    job.goalStatus = job.goalStatus || "active";
    job.safe = job.safe !== false;
    job.askNever = job.askNever !== false;
    job.noOverlap = job.noOverlap !== false;
    job.goalRequireEvidence = job.goalRequireEvidence !== false;
    job.goalRequireChecksPass = job.goalRequireChecksPass ?? job.goalChecks.length > 0;
    job.maxNoProgress = job.maxNoProgress ?? DEFAULT_GOAL_MAX_NO_PROGRESS;
  }
  job.lastRunAt = job.immediate ? 0 : now();
  if (job.untilChecklistComplete && !job.progressFile)
    return { ok: false, error: "--until-checklist-complete requires --progress-file <project.md>" };
  if (!job.action && !job.promptFile && !job.goalFile)
    return { ok: false, error: "Missing action. Example: /loop 0s continue from progress.md, /loop-goal ship the feature, or /loop 0s --prompt-file loop-prompt.md" };
  return { ok: true, job };
}
var DEFAULT_GOAL_MAX_NO_PROGRESS = 3;

// src/source/core/continuation.js
function isContinuationShorthand(value) {
  return CONTINUATION_SHORTHANDS.has(String(value || "").trim().toLowerCase().replace(/\s+/g, " "));
}
function isCompletionBoundedContinuation(value) {
  const text = String(value || "").trim();
  return COMPLETION_BOUNDED_PATTERNS.some((pattern) => pattern.test(text));
}
function continuationProjectInstruction(value) {
  if (!isContinuationShorthand(value) && !isCompletionBoundedContinuation(value))
    return "";
  const finish = isCompletionBoundedContinuation(value) ? " If you believe the project is finished, perform a fresh verification pass before declaring completion; report both that the project is complete and that no work remains only when you have concrete current evidence." : "";
  return `Treat this as continuation of the current project and conversation, not a fresh task. Inspect the repository state, relevant files, TODO/progress notes, recent changes, and git status as needed to identify the next unfinished step. Continue from existing work, do not redo completed work, and verify meaningful changes when practical.${finish}`;
}
var CONTINUATION_SHORTHANDS, COMPLETION_BOUNDED_PATTERNS;
var init_continuation = __esm(() => {
  CONTINUATION_SHORTHANDS = new Set([
    "continue",
    "continue.",
    "continue working",
    "keep going",
    "go on",
    "devam",
    "devam et",
    "devam et.",
    "devam et bakal\u0131m"
  ]);
  COMPLETION_BOUNDED_PATTERNS = [
    /\bbitene kadar\b/i,
    /\b(?:tamamen|komple) projeyi bitir\b/i,
    /\bi\u015Fi bitir\b/i,
    /\buntil (?:it(?:'s| is) )?(?:done|complete|completed|finished)\b/i,
    /\bfinish (?:the )?(?:project|task|work)\b/i,
    /\bkeep going until\b/i
  ];
});

// src/source/core/jobs.js
function presetDefaults(name) {
  if (name === "loop-compact")
    return { intervalMs: parseDuration("200m"), action: "/compact", kind: "compact", name: "compact", immediate: false };
  if (name === "loop-command" || name === "loop-cmd")
    return { intervalMs: 0, kind: "command", name: "command", immediate: false };
  if (name === "loop-prompt")
    return { intervalMs: 0, kind: "prompt", name: "prompt", immediate: true };
  if (name === "loop-ask")
    return { intervalMs: 0, kind: "prompt", name: "ask", immediate: false };
  if (name === "loop-shell")
    return { intervalMs: 0, kind: "shell", name: "shell", immediate: false };
  if (name === "loop-testfix")
    return { intervalMs: 0, name: "testfix", safe: true, askNever: true, verifyCommand: "npm test", testfixPreset: true, action: "Run the project tests. Fix failures. Re-run the tests. Test command hint: npm test" };
  if (name === "loop-progress")
    return { intervalMs: 0, name: "progress", safe: true, askNever: true, progressFile: "progress.md", action: "Read progress.md and continue the next unfinished TODO. Mark completed TODOs with [x]. Add useful TODOs when you discover them." };
  if (name === "loop-safe-dev")
    return { intervalMs: 0, name: "safe-dev", safe: true, askNever: true, noOverlap: true, checkpointOnly: true, batch: 5, progressFile: "progress.md", action: "Develop the project from progress.md. Work in small safe batches. Mark completed TODOs with [x]. Add new ideas to progress.md. Run tests/lint/build if available." };
  return { intervalMs: 0, name: "dev", askNever: true, progressFile: "progress.md", action: "Continue developing the project from progress.md. Mark completed TODOs with [x]. Add new ideas to progress.md. Run tests/lint/build if available." };
}
function jobLabel(job) {
  const title = job.name ? `${job.name}: ` : "";
  const kind = job.kind ? ` [${job.kind}]` : "";
  const limit = job.maxRuns > 0 ? `, max ${job.maxRuns}` : "";
  const runtime = job.maxRuntimeMs > 0 ? `, runtime ${durationToText(job.maxRuntimeMs)}` : "";
  const timeout = job.timeoutMs > 0 ? `, timeout ${durationToText(job.timeoutMs)}` : "";
  const compact = job.compactEveryRuns > 0 ? `, compact every ${job.compactEveryRuns} runs` : job.compactEveryMs > 0 ? `, compact every ${durationToText(job.compactEveryMs)}` : "";
  const verify = job.verifyCommand ? ", verify" : "";
  const preflight = job.preflightCommand ? ", preflight" : "";
  const failures = job.maxFailures > 0 ? `, max failures ${job.maxFailures}` : "";
  const noProgress = isGoalJob(job) && (job.maxNoProgress ?? DEFAULT_GOAL_MAX_NO_PROGRESS) > 0 ? `, max no-progress ${job.maxNoProgress ?? DEFAULT_GOAL_MAX_NO_PROGRESS}` : "";
  const stopFile = job.stopFile ? ", stop-file" : "";
  const watch = job.watchPaths?.length ? `, watch ${job.watchPaths.join(",")}` : "";
  const paused = job.paused ? ", paused" : "";
  return `${title}${durationToText(job.intervalMs)}${kind} -> ${job.action || `[prompt-file: ${job.promptFile}]`}${limit}${runtime}${timeout}${compact}${verify}${preflight}${failures}${noProgress}${stopFile}${watch}${paused}`;
}
function matchJob(job, target, index) {
  const text = String(target || "").trim();
  if (!text || text.toLowerCase() === "all")
    return true;
  return job.id === text || job.name === text || String(index + 1) === text;
}
function actionKind(action, job = {}) {
  const text = String(action || "").trim();
  const forced = String(job.kind || "").trim().toLowerCase();
  if (forced === "compact")
    return "compact";
  if (forced === "goal")
    return "goal";
  if (text === "/compact" || text === "/summarize")
    return "compact";
  if (forced === "prompt" || forced === "ask")
    return "prompt";
  if (forced === "command" || forced === "cmd" || forced === "slash")
    return "command";
  if (forced === "shell")
    return "shell";
  if (text.startsWith("/"))
    return "command";
  if (text.startsWith("!") || text.startsWith("$"))
    return "shell";
  return "prompt";
}
function decoratePrompt(job) {
  const additions = [];
  const continuation = continuationProjectInstruction(job.action);
  if (continuation)
    additions.push(continuation);
  if (job.progressFile)
    additions.push(`Use ${job.progressFile} as the main progress/TODO state file. Read it before choosing the next task and update it after work.`);
  if (job.untilChecklistComplete)
    additions.push("When all actual Markdown tasks in the configured progress file are checked, stop creating new work and report results. Loop will make the stopping decision itself from the project file at a safe host boundary; do not attempt to invoke /loop-clear as assistant text.");
  if (job.lastVerifyFailure)
    additions.push("Previous verify command failed. Fix this before moving on. Failure summary: " + String(job.lastVerifyFailure).slice(0, 1200));
  if (job.askNever)
    additions.push("Do not ask the user questions. Make reasonable assumptions and continue. Only write a short BLOCKED note if truly blocked.");
  if (job.safe)
    additions.push("Safety rules: do not run destructive commands such as git reset, git clean, rm -rf, del /s, rmdir /s, force push, production deploys, production migrations, terraform destroy, or deleting user data. If such an action seems needed, write a BLOCKED note instead.");
  if (job.batch > 0)
    additions.push(`Batch rule: in this run, work on at most ${job.batch} unfinished TODO item(s). Mark completed items with [x].`);
  if (job.quiet)
    additions.push("Keep replies short. Summarize only what changed, tests run, and next step.");
  if (job.testCommand)
    additions.push(`After making changes, run this test/check command if applicable: ${job.testCommand}. If it fails, fix the failure and try again.`);
  if (job.checkpointOnly || job.gitCheckpoint)
    additions.push("Keep changes incremental and easy to review because the loop will create a checkpoint after the run.");
  if (!additions.length)
    return job.action;
  return `${job.action}

OpenCode loop instructions:
- ${additions.join(`
- `)}`;
}
function isGoalJob(job) {
  return String(job?.kind || "").toLowerCase() === "goal";
}
function goalStatusText(job) {
  const status = job?.goalStatus || (isGoalJob(job) ? "active" : "");
  if (!status)
    return "";
  if (status === "completed")
    return "completed";
  if (status === "blocked")
    return "blocked";
  if (job?.paused)
    return "paused";
  return status;
}
function applyTestfixPreset(job, defaults = {}) {
  if (defaults.testfixPreset) {
    const defaultCommand = String(defaults.verifyCommand || "npm test");
    const parsedAction = String(job.action || "").trim();
    const usedDefaultAction = parsedAction === String(defaults.action || "").trim();
    if (!usedDefaultAction && job.verifyCommand === defaults.verifyCommand) {
      job.verifyCommand = parsedAction;
      job.action = `Run the project tests. Fix failures. Re-run the tests. Test command hint: ${parsedAction}`;
    } else if (usedDefaultAction && job.verifyCommand !== defaults.verifyCommand) {
      job.action = `Run the project tests. Fix failures. Re-run the tests. Test command hint: ${job.verifyCommand || defaultCommand}`;
    }
  }
  return job;
}
var init_jobs = __esm(() => {
  init_continuation();
});

// src/source/core/state.js
import { promises as fs } from "fs";
import { randomUUID as stateLockRandomUUID } from "crypto";
import os from "os";
import path3 from "path";
function stateDir(directory) {
  return path3.join(directory, STATE_DIR);
}
function statePath(directory, sessionID) {
  return path3.join(stateDir(directory), `${safeID(sessionID)}.json`);
}
async function ensureDir(directory) {
  await fs.mkdir(directory, { recursive: true });
}
async function ensureStateDir(directory) {
  const target = stateDir(directory);
  await assertStatePathSafe(directory, target);
  await ensureDir(target);
  await assertStatePathSafe(directory, target);
  try {
    await fs.writeFile(path3.join(target, STATE_IGNORE_FILE), STATE_IGNORE_CONTENT, { flag: "wx" });
  } catch (error) {
    if (error?.code !== "EEXIST")
      throw error;
  }
  return target;
}
function stateLockError(kind, detail) {
  const error = new Error(`OpenCode Loop state lock ${kind}: ${detail}`);
  error.code = "OPENCODE_LOOP_STATE_LOCK";
  return error;
}
async function assertStatePathSafe(directory, target) {
  const root = path3.resolve(directory);
  const relative = path3.relative(root, path3.resolve(target));
  if (relative === ".." || relative.startsWith(`..${path3.sep}`) || path3.isAbsolute(relative)) {
    throw stateLockError("unsafe_path", `path escapes project: ${target}`);
  }
  let current = root;
  for (const part of relative.split(path3.sep).filter(Boolean)) {
    current = path3.join(current, part);
    let info;
    try {
      info = await fs.lstat(current);
    } catch (error) {
      if (error?.code === "ENOENT")
        return;
      throw error;
    }
    if (info.isSymbolicLink())
      throw stateLockError("unsafe_path", `symbolic link or junction: ${current}`);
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
    && path3.basename(owner.candidateName) === owner.candidateName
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
  const candidate = path3.join(lockRoot, owner.candidateName)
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
    const staleCandidate = path3.join(lockRoot, current.candidateName)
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
  const targetDirectory = goalPeer ? path3.join(directory,".opencode","goal-locks") : stateDir(directory)
  await assertStatePathSafe(directory, targetDirectory)
  if (goalPeer) await fs.mkdir(targetDirectory,{recursive:true})
  else await ensureStateDir(directory)
  await assertStatePathSafe(directory, targetDirectory)
  const target = goalPeer ? path3.join(targetDirectory,goalLeaseHash("sha256").update(sessionID).digest("hex").slice(0,32)) : statePath(directory, sessionID)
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
async function withGoalAdmissionLease(directory,sessionID,fn) {
  const release=await acquireStateProcessLock(directory,sessionID,true)
  try { return await fn() } finally { await release() }
}

function stateLockKey(directory, sessionID) {
  return `${path3.resolve(directory)}:${safeID(sessionID)}`;
}
async function withStateWriteLock(directory, sessionID, fn) {
  const key = stateLockKey(directory, sessionID);
  const previous = stateWriteLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const next = previous.catch(() => {}).then(() => current);
  stateWriteLocks.set(key, next);
  await previous.catch(() => {});
  let unlock;
  try {
    unlock = await acquireStateProcessLock(directory, sessionID);
    return await fn();
  } finally {
    try {
      if (unlock)
        await unlock();
    } finally {
      release();
      if (stateWriteLocks.get(key) === next)
        stateWriteLocks.delete(key);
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
async function readLoopShardBytes(file, maximum=MAX_LOOP_SHARD_BYTES) {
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
async function peekState(directory, sessionID) {
  return readStateFile(directory, sessionID, { backupCorrupt: false });
}
async function readState(directory, sessionID) {
  const state = await readStateFile(directory, sessionID);
  Object.defineProperty(state, STATE_BASELINE, {
    value: structuredClone(state.jobs || []),
    enumerable: false,
    configurable: false,
    writable: true
  });
  return state;
}
function isRetriableStateWriteError(error) {
  const code = error?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY" || code === "EEXIST" || code === "EAGAIN";
}
async function delay(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
async function writeFileAtomically(target, contents, options = {}) {
  const encoding = options.encoding || "utf8";
  const requested = Number(options.attempts);
  const attempts = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 20) : 8;
  // Keep the staging file on the same filesystem as the live shard. Never
  // truncate a reservation file in response to EXDEV or Windows locks.
  const temp = path3.join(path3.dirname(target), `.loop-write-${process.pid}-${stateLockRandomUUID()}.tmp`);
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
          try { const dir=await fs.open(path3.dirname(target),"r"); try { await dir.sync(); } finally { await dir.close(); } } catch {}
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
  if (Object.is(left, right))
    return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}
function mergeStateJob(baseJob, intendedJob, currentJob) {
  const merged = structuredClone(currentJob || {});
  const keys = new Set([
    ...Object.keys(baseJob || {}),
    ...Object.keys(intendedJob || {})
  ]);
  for (const key of keys) {
    const baseHas = Object.prototype.hasOwnProperty.call(baseJob || {}, key);
    const intendedHas = Object.prototype.hasOwnProperty.call(intendedJob || {}, key);
    const currentHas = Object.prototype.hasOwnProperty.call(currentJob || {}, key);
    const intendedChanged = baseHas !== intendedHas || !stateValuesEqual(baseJob?.[key], intendedJob?.[key]);
    if (!intendedChanged)
      continue;
    const currentChanged = baseHas !== currentHas || !stateValuesEqual(baseJob?.[key], currentJob?.[key]);
    const sameResult = intendedHas === currentHas && stateValuesEqual(intendedJob?.[key], currentJob?.[key]);
    if (currentChanged && !sameResult)
      continue;
    if (intendedHas)
      merged[key] = structuredClone(intendedJob[key]);
    else
      delete merged[key];
  }
  return merged;
}
function mergeStateJobs(baseJobs, intendedJobs, currentJobs) {
  const byID = (jobs) => new Map((jobs || []).filter((job) => job?.id).map((job) => [job.id, job]));
  const base = byID(baseJobs);
  const intended = byID(intendedJobs);
  const current = byID(currentJobs);
  const merged = [];
  for (const currentJob of currentJobs || []) {
    const id = currentJob?.id;
    if (!id || !base.has(id)) {
      merged.push(structuredClone(currentJob));
      continue;
    }
    const baseJob = base.get(id);
    const intendedJob = intended.get(id);
    if (!intendedJob) {
      if (!stateValuesEqual(baseJob, currentJob))
        merged.push(structuredClone(currentJob));
      continue;
    }
    merged.push(mergeStateJob(baseJob, intendedJob, currentJob));
  }
  for (const intendedJob of intendedJobs || []) {
    const id = intendedJob?.id;
    if (!id || base.has(id) || current.has(id))
      continue;
    merged.push(structuredClone(intendedJob));
  }
  return merged;
}
async function writeState(directory, sessionID, state, { admission, expectedReservation, expectedJobs, replaceName, newJobID } = {}) {
  return withStateWriteLock(directory, sessionID, async () => {
    const target = statePath(directory, sessionID);
    await assertStatePathSafe(directory, target);
    const current = await readStateFile(directory, sessionID);
    const baseline = state?.[STATE_BASELINE];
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
      const matches = (rows) => (rows || []).filter(job => job?.id === admission.jobID);
      const before = matches(baseline), live = matches(current.jobs), intended = matches(state.jobs);
      if (!Array.isArray(baseline) || before.length !== 1 || live.length !== 1 || intended.length !== 1
        || (current.jobs || []).some(job => job?.v2Run)
        || !stateValuesEqual(before[0], live[0])
        || intended[0].v2Run?.id !== admission.runID) return false;
    }
    let jobs = structuredClone(state.jobs || []);
    if (Array.isArray(baseline)) {
      jobs = mergeStateJobs(baseline, jobs, current.jobs || []);
    }
    if (admission && (jobs.filter(job => job?.v2Run).length !== 1 ||
      !jobs.some(job => job?.id === admission.jobID && job.v2Run?.id === admission.runID))) return false;
    assertStoredLoopJobs(jobs);
    const payload = JSON.stringify({ version: 4, jobs }, null, 2);
    if (Buffer.byteLength(payload,"utf8")>MAX_LOOP_SHARD_BYTES) throw new Error("Loop state exceeds 8 MB; existing state was not replaced.");
    await writeFileAtomically(target, payload);
    state.jobs = structuredClone(jobs);
    if (Array.isArray(baseline))
      state[STATE_BASELINE] = structuredClone(jobs);
    return true;
  });
}
async function removeState(directory, sessionID) {
  await withStateWriteLock(directory, sessionID, async () => {
    const target = statePath(directory, sessionID);
    await assertStatePathSafe(directory, target);
    try {
      await fs.unlink(target);
    } catch (error) {
      if (error?.code !== "ENOENT")
        throw error;
    }
  });
}
var STATE_DIR = ".opencode/opencode-loop", STATE_IGNORE_FILE = ".gitignore", STATE_IGNORE_CONTENT = `# OpenCode Loop runtime state and logs; do not commit this directory.
*
`, STATE_BASELINE, stateWriteLocks, STATE_PROCESS_LOCK_TIMEOUT_MS = 5000, STATE_PROCESS_LOCK_POLL_MS = 20;
var init_state = __esm(() => {
  STATE_BASELINE = Symbol("opencode-loop-state-baseline");
  stateWriteLocks = new Map;
});

// src/source/core/process.js
import { promises as fs2 } from "fs";
import path4 from "path";
import { spawn as spawn2 } from "child_process";
async function appendLoopLog(directory, line, extra = {}) {
  try {
    await ensureStateDir(directory);
    await fs2.appendFile(path4.join(stateDir(directory), "loop.log"), JSON.stringify({ time: new Date().toISOString(), line, ...extra }) + `
`);
  } catch {}
}
async function readSmallTextFile(filePath, maxBytes = 120_000) {
  if(!Number.isSafeInteger(maxBytes)||maxBytes<0) return "";
  let handle;
  try {
    const info=await fs2.stat(filePath);
    if(!info.isFile()||info.size>maxBytes)return "";
    handle=await fs2.open(filePath,"r");
    const opened=await handle.stat();
    if(!opened.isFile()||opened.size>maxBytes||opened.dev!==info.dev||opened.ino!==info.ino)return "";
    const bytes=Buffer.alloc(Math.min(maxBytes+1,opened.size+1));
    let offset=0;
    while(offset<bytes.length) {
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset!==opened.size || (await handle.stat()).size!==opened.size) return "";
    return bytes.subarray(0,offset).toString("utf8");
  } catch {return "";}
  finally {if(handle)await handle.close().catch(()=>{});}
}

// A long-running Loop log is not an empty log once it exceeds the read limit.
// Read a fixed tail window, discard incomplete JSONL records and cap the
// display separately so a diagnostic cannot inject megabytes into a session.
async function readLoopLogTail(filePath, lineLimit=60, filter=()=>true) {
  let handle;
  try {
    const before=await fs2.lstat(filePath);
    if (!before.isFile() || before.isSymbolicLink()) return "Loop log unavailable: not a regular file.";
    handle=await fs2.open(filePath,"r");
    const info=await handle.stat();
    if (!info.isFile() || info.dev!==before.dev || info.ino!==before.ino) return "Loop log changed during open; retry.";
    const start=Math.max(0,info.size-2_000_000);
    const bytes=Buffer.alloc(info.size-start);
    let offset=0;
    while(offset<bytes.length) {
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,start+offset);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    if(offset!==bytes.length) return "Loop log changed during reading; retry.";
    const raw=bytes.toString("utf8");
    let lines=raw.split(/\r?\n/);
    if(start>0) lines.shift();
    if(!raw.endsWith("\n")) lines.pop();
    lines=lines.filter(line=>line.trim()&&filter(line)).slice(-lineLimit);
    const kept=[];
    let length=0;
    for(let i=lines.length-1;i>=0;i--) {
      const line=lines[i];
      if(length+line.length+1>64_000) break;
      kept.unshift(line);
      length+=line.length+1;
    }
    if(!kept.length) return lines.length?"Latest Loop log record exceeds display limit.":start>0?"No complete matching records in the last 2 MB of Loop log.":"No Loop log entries.";
    return (kept.length<lines.length?"[Older log records omitted]\n":"")+kept.join("\n");
  } catch(error) {
    return error?.code==="ENOENT"?"No Loop log found.":"Loop log unavailable; inspect the log file.";
  } finally {if(handle)await handle.close().catch(()=>{});}
}

// A noisy command must not allocate an unbounded buffer in the host.
// Preserve complete output up to 16 MiB per stream; a truncated result
// cannot be used as successful verification or a complete Git patch.
// Own a separate process group on POSIX. Shell close alone does not prove
// that the configured command's descendants have stopped.
function stopLoopChildTree(child) {
  const pid = child.pid;
  if (!Number.isSafeInteger(pid) || pid <= 0) return Promise.resolve();
  const fallback = () => { try { child.kill("SIGKILL"); } catch {} };
  if (process.platform !== "win32") {
    let uncertain;
    try { process.kill(-pid, "SIGTERM"); }
    catch (error) {
      if (error?.code === "ESRCH") return Promise.resolve();
      uncertain = true;
      try { child.kill("SIGTERM"); } catch {}
    }
    return new Promise(resolve => {
      // Do not cancel escalation when the parent exits first.
      setTimeout(() => {
        try { process.kill(-pid, "SIGKILL"); }
        catch (error) {
          if (error?.code !== "ESRCH") { uncertain = true; fallback(); }
        }
        resolve(uncertain ? "Loop process-group cleanup could not be confirmed." : undefined);
      }, 1000);
    });
  }
  // Match the native shell host's bounded Windows tree cleanup. A failed
  // taskkill is not proof that all descendants exited.
  return new Promise(resolve => {
    let killer, watchdog, finished = false;
    const finish = confirmed => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      if (!confirmed) fallback();
      setTimeout(() => resolve(confirmed ? undefined : "Loop process-tree cleanup could not be confirmed."), 300);
    };
    try {
      killer = spawn2("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      watchdog = setTimeout(() => {
        try { killer.kill(); } catch {}
        finish(false);
      }, 5000);
      killer.once("error", () => finish(false));
      killer.once("close", code => finish(code === 0));
    } catch { finish(false); }
  });
}

async function collectLoopChild(command,args,cwd,timeoutMs,shell) {
  return await new Promise((resolve) => {
    const child = spawn2(command,args,{cwd,shell,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});
    const limit=16*1024*1024;
    const stdout=[],stderr=[];
    let outBytes=0,errBytes=0,timedOut=false,outputTruncated=false,spawnError;
    let termination;
    const capture=(chunks,data,used)=>{
      const bytes=Buffer.isBuffer(data)?data:Buffer.from(data);
      const remaining=Math.max(0,limit-used);
      if(bytes.length>remaining)outputTruncated=true;
      if(remaining)chunks.push(bytes.length>remaining?Buffer.from(bytes.subarray(0,remaining)):bytes);
      return used+Math.min(remaining,bytes.length);
    };
    const timeout=Number.isFinite(timeoutMs)&&timeoutMs>0?Math.min(timeoutMs,2147483647):120000;
    const timer=setTimeout(()=>{
      timedOut=true;
      termination=stopLoopChildTree(child);
    },timeout);
    child.stdout?.on("data",data=>{outBytes=capture(stdout,data,outBytes);});
    child.stderr?.on("data",data=>{errBytes=capture(stderr,data,errBytes);});
    child.on("error",error=>{spawnError=String(error);});
    child.once("close",async code=>{
      clearTimeout(timer);
      // The timeout remains failed evidence even if the shell exits 0.
      const cleanupDiagnostic=await termination;
      const diagnostics=[Buffer.concat(stderr).toString("utf8"),spawnError,cleanupDiagnostic,
        outputTruncated?"Loop output exceeded the 16 MiB per-stream capture limit.":undefined,
        timedOut?"Loop child process exceeded its timeout.":undefined].filter(Boolean).join("\n");
      resolve({code:timedOut?124:outputTruncated?125:spawnError?-1:(code??-1),
        stdout:Buffer.concat(stdout).toString("utf8"),stderr:diagnostics,timedOut,outputTruncated});
    });
  });
}

async function runProcess(command,args,cwd,timeoutMs=60000) {
  return collectLoopChild(command,args,cwd,timeoutMs,false);
}
async function runShellCommand(command,cwd,timeoutMs=120000) {
  return collectLoopChild(command,[],cwd,timeoutMs,true);
}

var init_process = __esm(() => {
  init_state();
});

// src/source/runtime/goal-report.js
var init_goal_report = __esm(() => {
  init_jobs();
  init_state();
});
// src/source/runtime/goal-prompt.js
import path5 from "path";
async function buildGoalPrompt(directory, job) {
  const sections = [];
  sections.push(`Working directory:
${path5.resolve(directory)}
Keep every file operation inside this directory. Prefer workspace-relative paths such as "src/index.js"; never turn a relative path into a root path such as "/src/index.js".`);
  const objective = String(job.action || "").trim();
  if (objective)
    sections.push(`Goal objective:
${objective}`);
  if (job.goalFile) {
    const text = await readSmallTextFile(path5.resolve(directory, job.goalFile), 120000);
    if (text.trim())
      sections.push(`Goal file ${job.goalFile}:
${text.trim()}`);
    else
      sections.push(`Goal file ${job.goalFile} was requested but could not be read. Continue from the inline goal objective.`);
  }
  if (job.promptFile) {
    const text = await readSmallTextFile(path5.resolve(directory, job.promptFile), 120000);
    if (text.trim())
      sections.push(`Extra goal instructions from ${job.promptFile}:
${text.trim()}`);
  }
  if (job.goalAcceptance?.length)
    sections.push(`Acceptance criteria:
` + job.goalAcceptance.map((item, index) => `${index + 1}. ${item}`).join(`
`));
  if (job.goalChecks?.length)
    sections.push(`Verification commands that define useful evidence:
` + job.goalChecks.map((item, index) => `${index + 1}. ${item}`).join(`
`));
  if (job.verifyCommand)
    sections.push(`Post-turn verify command configured by the loop: ${job.verifyCommand}`);
  if (job.lastGoalChecks?.length)
    sections.push(`Latest goal check results:
` + job.lastGoalChecks.map((item) => `- ${item.command}: exit ${item.code}`).join(`
`));
  if (job.lastVerifyFailure)
    sections.push(`Previous verify/check failure summary:
` + String(job.lastVerifyFailure).slice(0, 1600));
  if (job.goalCompletionRejectedReason)
    sections.push(`Previous completion attempt was rejected:
${job.goalCompletionRejectedReason}`);
  if ((job.maxNoProgress ?? DEFAULT_GOAL_MAX_NO_PROGRESS) > 0)
    sections.push(`No-progress guard:
${job.noProgressCount || 0}/${job.maxNoProgress ?? DEFAULT_GOAL_MAX_NO_PROGRESS} recent turn(s) without recorded meaningful progress.`);
  if (job.goalProgress?.length)
    sections.push(`Recent goal progress:
` + job.goalProgress.slice(-5).map((item) => `- ${item.time}: ${item.summary}`).join(`
`));
  for (const file of job.includeFiles || []) {
    const text = await readSmallTextFile(path5.resolve(directory, file), 80000);
    if (text.trim())
      sections.push(`Context from ${file}:
${text.trim().slice(0, 20000)}`);
  }
  return `${GOAL_PROMPT_PREFIX}.

You are pursuing an experimental persistent goal for this OpenCode session. This is not a timer loop and not a one-shot prompt. Keep working toward the goal until it is completed, blocked, paused, cleared, or stopped by safety limits.

Rules:
- Work on the next smallest useful step toward the goal.
- Prefer direct code changes, tests, typechecks, builds, and evidence over discussion.
- Do not claim the goal is complete unless the acceptance criteria are satisfied and verification evidence supports it.
- If verification commands are configured, do not call opencode_loop_goal_complete until the latest relevant checks have passed unless the user explicitly overrides the goal.
- Completion evidence must be concrete: mention commands, files, checks, results, or code inspection details.
- When the goal is complete, call the tool opencode_loop_goal_complete with a summary and evidence.
- If you are truly blocked and need user input, call the tool opencode_loop_goal_blocked with the reason and what is needed.
- If you made meaningful progress but the goal is not complete, call the tool opencode_loop_goal_progress with the summary and next step.
- If you cannot make meaningful progress for this turn, call opencode_loop_goal_blocked instead of repeating the same attempt.
- Do not call completion tools just to be polite; only call them when the state is real.
- Do not ask the user questions unless blocked; make reasonable assumptions and continue.
- Follow safety rules: no destructive commands, force pushes, production deploys, production database resets, or deleting user data.

${sections.join(`

---

`)}`;
}
var GOAL_PROMPT_PREFIX = "EXPERIMENTAL OPENCODE GOAL MODE ITERATION";
var init_goal_prompt = __esm(() => {
  init_process();
});

// src/source/runtime/goal-runtime.js
var init_goal_runtime = __esm(() => {
  init_jobs();
  init_state();
  init_process();
  init_goal_report();
  init_goal_prompt();
  init_goal_report();
});

// src/source/runtime/job-workspace.js
import { promises as fs3 } from "fs";
import path6 from "path";
function requireFunction(value, name) {
  if (typeof value !== "function")
    throw new TypeError(`createJobWorkspaceRuntime requires ${name}`);
  return value;
}
function dangerousShell(command) {
  const text = String(command || "").toLowerCase();
  return [
    /\brm\b(?=[^\r\n]*\s-{1,2}(?:[a-z]*r[a-z]*|recursive)\b)(?=[^\r\n]*\s-{1,2}(?:[a-z]*f[a-z]*|force)\b)/,
    /\bremove-item\b[^\r\n]*(?:-recurse|-force)/,
    /\bgit\s+reset\b/,
    /\bgit\s+clean\b/,
    /\bgit\s+push\b/,
    /\bdel\b[^\r\n]*\s\/s\b/,
    /\b(?:rmdir|rd)\b[^\r\n]*\s\/s\b/,
    /(?:^|[;&|]\s*)format(?:\.com)?\s+(?:[a-z]:|\/(?:fs|q)\b)/,
    /\bterraform\s+destroy\b/,
    /\bkubectl\s+delete\b/,
    /\bdeploy\b.*\bproduction\b/
  ].some((pattern) => pattern.test(text));
}
function createJobWorkspaceRuntime(options = {}) {
  const toast = requireFunction(options.toast, "toast");
  const runProcess2 = typeof options.runProcess === "function" ? options.runProcess : runProcess;
  const appendLoopLog2 = typeof options.appendLoopLog === "function" ? options.appendLoopLog : appendLoopLog;
  const readSmallTextFile2 = typeof options.readSmallTextFile === "function" ? options.readSmallTextFile : readSmallTextFile;
  const buildGoalPrompt2 = typeof options.buildGoalPrompt === "function" ? options.buildGoalPrompt : buildGoalPrompt;
  async function buildPrompt(directory, job) {
    if (isGoalJob(job))
      return await buildGoalPrompt2(directory, job);
    const sections = [];
    if (job.promptFile) {
      const text = await readSmallTextFile2(path6.resolve(directory, job.promptFile));
      if (text.trim())
        sections.push(`Instructions from ${job.promptFile}:
${text.trim()}`);
      else
        sections.push(`Prompt file ${job.promptFile} was requested but could not be read. Continue from the regular action instead.`);
    }
    if (job.action)
      sections.push(decoratePrompt(job));
    for (const file of job.includeFiles || []) {
      const text = await readSmallTextFile2(path6.resolve(directory, file), 80000);
      if (text.trim())
        sections.push(`Context from ${file}:
${text.trim().slice(0, 20000)}`);
    }
    return sections.join(`

---

`) || decoratePrompt(job);
  }
  async function ensureBranch(directory, job, client, sessionID, isCurrent = () => true) {
    if (!job.branch || job.branchDone || !await isCurrent()) return job
    const branch = safeID(job.branch)
    const successful = result => result.code === 0 && !result.timedOut && !result.outputTruncated
    const inRepo = await runProcess2("git", ["rev-parse", "--is-inside-work-tree"], directory, 10_000)
    if (!await isCurrent()) return job
    if (!successful(inRepo)) { job.branchDone = false; job.branchUnavailable = true; return job }
    let result = await runProcess2("git", ["switch", branch], directory, 30_000)
    if (!await isCurrent()) return job
    // A timeout, truncated result or failed spawn cannot establish that the
    // first switch failed cleanly. Do not start another Git mutation on it.
    if (Number.isInteger(result.code) && result.code > 0 && ![124, 125].includes(result.code) && !result.timedOut && !result.outputTruncated) {
      result = await runProcess2("git", ["switch", "-c", branch], directory, 30_000)
      if (!await isCurrent()) return job
    }
    job.branchDone = successful(result)
    if (job.branchDone) delete job.branchUnavailable
    else job.branchUnavailable = true
    await toast(client, job.branchDone ? `Loop branch active: ${branch}` : `Could not switch/create branch: ${branch}`, job.branchDone ? "success" : "warning")
    await appendLoopLog2(directory, "branch", { sessionID, branch, code: result.code })
    return job
  }
  async function snapshotPaths(directory, files) {
    const snapshot = {};
    for (const file of files || []) {
      try {
        const stat = await fs3.stat(path6.resolve(directory, file));
        snapshot[file] = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        snapshot[file] = "missing";
      }
    }
    return snapshot;
  }
  async function watchChanged(directory, job) {
    if (!job.watchPaths?.length)
      return false;
    const next = await snapshotPaths(directory, job.watchPaths);
    const previous = job.watchSnapshot || {};
    const changed = job.watchPaths.some((file) => previous[file] !== next[file]);
    if (changed)
      job.watchSnapshot = next;
    return changed;
  }
  async function fileContains(filePath, needle) {
    try {
      const stat = await fs3.stat(filePath);
      if (!stat.isFile() || stat.size > MAX_SCAN_BYTES)
        return false;
      return (await fs3.readFile(filePath, "utf8")).includes(needle);
    } catch {
      return false;
    }
  }
  async function untilReached(directory, job) {
    if (!job.until)
      return false;
    const controlRoots = new Set([
      stateDir(directory),
      ...["goals", "goal-locks", "goal-handoff-locks", "goal-sequences"].map((name) => path6.join(directory, ".opencode", name))
    ].map((root) => path6.resolve(root).toLowerCase()));
    const files = ["progress.md", "PROGRESS.md", "todo.md", "TODO.md", "todolist.md", "TODOLIST.md", path6.join(".opencode", "opencode-loop", "until.txt")];
    for (const file of files)
      if (await fileContains(path6.resolve(directory, file), job.until))
        return true;
    let scanned = 0;
    async function walk(current) {
      if (scanned >= MAX_SCAN_FILES)
        return false;
      let entries;
      try {
        entries = await fs3.readdir(current, { withFileTypes: true });
      } catch {
        return false;
      }
      for (const entry of entries) {
        if (scanned >= MAX_SCAN_FILES)
          return false;
        if ([".git", "node_modules", "dist", "build", ".next", "coverage"].includes(entry.name))
          continue;
        const full = path6.join(current, entry.name);
        if (controlRoots.has(path6.resolve(full).toLowerCase()))
          continue;
        if (entry.isDirectory()) {
          if (await walk(full))
            return true;
        } else if (entry.isFile() && /\.(md|txt|json|yaml|yml)$/i.test(entry.name)) {
          scanned++;
          if (await fileContains(full, job.until))
            return true;
        }
      }
      return false;
    }
    return await walk(directory);
  }
  async function createCheckpoint(directory, sessionID, job, client, isCurrent = () => true) {
    if (!job.checkpointOnly && !job.gitCheckpoint) return "not-requested";
    // Keep the existing opt-in checkpoint scope, but never report success
    // for a failed git operation or start another phase after ownership changes.
    const fail = async (phase, code) => {
      job.lastCheckpointError = phase + " (exit " + code + ")";
      await appendLoopLog(directory,"checkpoint-failed",{sessionID,jobID:job.id,phase,code}).catch(()=>{});
      await toast(client,"Loop checkpoint failed: "+phase,"warning");
      return "failed";
    };
    const valid = async () => Boolean(await isCurrent());
    if (!await valid()) return "review";
    const inRepo = await runProcess2("git",["rev-parse","--is-inside-work-tree"],directory,10000);
    if (!await valid()) return "review";
    if (inRepo.code!==0) return fail("repository",inRepo.code);
    const status = await runProcess2("git",["status","--short"],directory,30000);
    if (!await valid()) return "review";
    if (status.code!==0) return fail("status",status.code);
    if (!status.stdout.trim()) { delete job.lastCheckpointError; return "clean"; }
    const diff = await runProcess2("git",["diff","--binary"],directory,120000);
    if (!await valid()) return "review";
    if (diff.code!==0) return fail("diff",diff.code);
    const staged = await runProcess2("git",["diff","--cached","--binary"],directory,120000);
    if (!await valid()) return "review";
    if (staged.code!==0) return fail("staged-diff",staged.code);
    const timestamp = new Date().toISOString().replace(/[:.]/g,"-");
    const checkpointDir = path6.join(stateDir(directory),"checkpoints",safeID(sessionID));
    await ensureStateDir(directory);
    await ensureDir(checkpointDir);
    if (!await valid()) return "review";
    const prefix = timestamp+"-"+safeID(job.name||job.id)+"-"+Math.random().toString(36).slice(2,10);
    try {
      await fs3.writeFile(path6.join(checkpointDir,prefix+".status.txt"),status.stdout+status.stderr,{flag:"wx",mode:0o600});
      if (!await valid()) return "review";
      await fs3.writeFile(path6.join(checkpointDir,prefix+".patch"),diff.stdout+"\n"+staged.stdout,{flag:"wx",mode:0o600});
    } catch(error) { return fail("write",String(error?.code||"unknown")); }
    if (!await valid()) return "review";
    if (job.gitCheckpoint) {
      const added=await runProcess2("git",["add","-A"],directory,120000);
      if (!await valid()) return "review";
      if (added.code!==0) return fail("add",added.code);
      const committed=await runProcess2("git",["commit","-m","chore: opencode loop checkpoint "+timestamp],directory,120000);
      if (!await valid()) return "review";
      if (committed.code!==0) return fail("commit",committed.code);
    }
    delete job.lastCheckpointError;
    job.lastCheckpointAt=Date.now();
    await toast(client,"Loop checkpoint saved: "+prefix,"success");
    return "saved";
  }

  return {
    buildPrompt,
    ensureBranch,
    snapshotPaths,
    watchChanged,
    untilReached,
    createCheckpoint
  };
}
var MAX_SCAN_FILES = 200, MAX_SCAN_BYTES = 2000000;
var init_job_workspace = __esm(() => {
  init_jobs();
  init_state();
  init_process();
  init_goal_runtime();
});

// src/source/opencode2/native-plugin.js
import path11 from "path";

// src/source/opencode2/session-location.js
import path from "path";
// Bound the wait, not the host operation: a non-cooperative server may
// still answer later, but that response cannot authorize this attempt.
async function readNativeSessionWithin(getSession, sessionID, signals = []) {
  if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
  let timer;
  let rejectWait;
  const cancelled = new Promise((_,reject)=>{
    rejectWait=reject;
    timer=setTimeout(()=>reject(new Error("Session lookup timed out")),5000);
  });
  const abort=()=>rejectWait(new Error("Session lookup cancelled"));
  for (const signal of signals) signal?.addEventListener("abort",abort,{once:true});
  try {
    const session=await Promise.race([cancelled,Promise.resolve().then(()=>{
      if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
      return getSession({sessionID});
    })]);
    if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
    return session;
  } finally {
    clearTimeout(timer);
    for (const signal of signals) signal?.removeEventListener("abort",abort);
  }
}

function createNativeSessionLocationGuard({ directory, workspaceID, getSession, signals = [] }) {
  const expected = path.resolve(directory);
  return async (sessionID) => {
    if (typeof sessionID !== "string" || !sessionID || typeof getSession !== "function")
      return false;
    try {
      const session = await readNativeSessionWithin(getSession, sessionID, signals);
      if (session?.id !== sessionID || typeof session.location?.directory !== "string" || !path.isAbsolute(session.location.directory))
        return false;
      if (path.relative(expected, path.resolve(session.location.directory)) !== "")
        return false;
      return (session.location.workspaceID ?? "") === (workspaceID ?? "");
    } catch {
      return false;
    }
  };
}

// src/source/opencode2/native-shell.js
import { spawn } from "child_process";
import { randomUUID } from "crypto";
function createNativeShellHost({ directory, onTerminal, onError = () => {} } = {}) {
  if (!directory || typeof onTerminal !== "function")
    throw new TypeError("Native shell requires directory and onTerminal");
  const tasks = new Set();
  let uncertainTermination = false;
  let disposed = false;
  let disposal;
  const report = (error) => {
    try {
      onError(error);
    } catch {}
  };
  const tail = (text, data) => (text + String(data)).slice(-64000);
  function terminate(task) {
    if (task.termination)
      return task.termination;
    if (task.settled || !task.child.pid)
      return Promise.resolve();
    const pid = task.child.pid;
    task.termination = new Promise((resolve) => {
      if (process.platform === "win32") {
        // A failed or stalled taskkill does not establish process-tree exit.
        // Bound the helper and retain the reservation on uncertain termination.
        let killer, timer, finished = false;
        const finish = (confirmed, error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          if (!confirmed) {
            task.terminationUncertain = true;
            uncertainTermination = true;
            if (error) report(error);
            try { if (!task.settled) task.child.kill(); } catch {}
          }
          resolve();
        };
        try {
          killer = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
          timer = setTimeout(() => {
            try { killer.kill(); } catch {}
            finish(false, new Error("Native shell taskkill timed out; reservation retained"));
          }, 5000);
          killer.once("error", error => finish(false, error));
          killer.once("close", code => finish(code === 0, code === 0 ? undefined : new Error("Native shell taskkill did not confirm tree exit")));
        } catch (error) { finish(false, error); }
      } else {
        try {
          process.kill(-pid, "SIGTERM");
        } catch {
          try {
            task.child.kill("SIGTERM");
          } catch {}
        }
        setTimeout(() => {
          try { process.kill(-pid, "SIGKILL") } catch (error) {
            if (error?.code !== "ESRCH") {
              task.terminationUncertain = true;
              uncertainTermination = true;
              report(error);
            }
          }
          resolve();
        }, 1000);
      }
    });
    return task.termination;
  }
  async function dispatch(request) {
    if (disposed)
      throw new Error("Native shell is disposed");
    if (!request?.sessionID || typeof request.command !== "string" || !request.command.trim())
      throw new TypeError("Native shell requires sessionID and command");
    const shellID = request.id || `shell_loop_${randomUUID().replaceAll("-", "")}`;
    const child = spawn(request.command, { cwd: directory, shell: true, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const task = { child, settled: false, timedOut: false, cancelled: false, stdout: "", stderr: "" };
    task.closed = new Promise((resolve) => {
      task.resolve = resolve;
    });
    tasks.add(task);
    child.stdout?.on("data", (chunk) => {
      task.stdout = tail(task.stdout, chunk);
    });
    child.stderr?.on("data", (chunk) => {
      task.stderr = tail(task.stderr, chunk);
    });
    const delay = Number(request.timeoutMs);
    task.timer = setTimeout(() => {
      task.timedOut = true;
      terminate(task);
    }, Number.isFinite(delay) && delay > 0 ? Math.min(delay, 2147483647) : 120000);
    task.timer.unref?.();
    child.once("close", async (code, signal) => {
      task.settled = true;
      clearTimeout(task.timer);
      await task.termination;
      tasks.delete(task);
      const event = {
        kind: "shell",
        action: "ended",
        directory,
        sessionID: request.sessionID,
        shellID,
        status: task.timedOut ? "timeout" : task.cancelled || signal || code === null ? "killed" : "exited",
        code: task.timedOut ? 124 : Number.isInteger(code) ? code : -1,
        stdout: task.stdout,
        stderr: task.stderr
      };
      task.resolve(event);
      if (task.terminationUncertain || (task.spawnError && child.pid)) {
        uncertainTermination = true;
        // An observed close is not confirmed process-tree exit.
        Promise.resolve().then(() => onTerminal({...event, action:"uncertain"})).catch(report);
      } else {
        Promise.resolve().then(() => onTerminal(event)).catch(report);
      }
    });
    return new Promise((resolve, reject) => {
      child.once("spawn", () => resolve({ id: shellID, status: "running" }));
      child.once("error", (error) => {
        task.spawnError = true;
        reject(error);
      });
    });
  }
  function dispose() {
    if (disposal)
      return disposal;
    disposed = true;
    const active = [...tasks];
    for (const task of active) {
      task.cancelled = true;
      terminate(task);
    }
    let timer;
    disposal = Promise.race([
      Promise.allSettled(active.map((task) => task.closed)).then(() => {
        if (uncertainTermination || active.some(task=>task.terminationUncertain)) throw new Error("Native shell cleanup could not confirm process-tree exit; reservations retained");
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Native shell cleanup incomplete; unresolved reservations retained")), 10000); }),
    ]).finally(() => clearTimeout(timer));
    return disposal;
  }
  return Object.freeze({ dispatch, dispose, activeCount: () => tasks.size });
}

// src/source/opencode2/native-runtime.js
import { randomUUID as randomUUID2 } from "crypto";

// src/source/opencode2/native-companion.js
import { createHash } from "crypto";
import { lstat, readFile } from "fs/promises";
import path2 from "path";
async function readCompanionWithDeadline(request) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("Companion ownership query timed out"));
      controller.abort();
    }, 3000);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => request(controller.signal)), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
async function nativeGoalReservesSession(directory, sessionID) {
  try { return await readCompanionWithDeadline(() => readGoalShardReservation(directory, sessionID)); }
  catch { return true; }
}

async function readGoalShardReservation(directory, sessionID) {
  const shard = createHash("sha256").update(sessionID).digest("hex").slice(0, 32)
  const root = path2.resolve(directory)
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
      if (path2.relative(rootReal,await companionRealpath(root)) !== "") return false
      for (const entry of observed) {
        const live = await lstat(entry.file)
        if (live.isSymbolicLink() || live.dev !== entry.info.dev || live.ino !== entry.info.ino ||
            (entry.directory ? !live.isDirectory() : !live.isFile() ||
              live.size !== entry.info.size || live.mtimeMs !== entry.info.mtimeMs || live.ctimeMs !== entry.info.ctimeMs)) return false
      }
      return true
    }
    for (const [index, part] of parts.entries()) {
      file = path2.join(file, part)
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

var nativeGoalRPC = Object.freeze({
  id: "opencode.goal",
  methods: {
    get: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false
      },
      output: { anyOf: [{ type: "null" }, { type: "object" }] }
    }
  },
  events: {}
});
function expectsBuiltInGoal(version) {
  const match = String(version || "").match(/(?:^|[^0-9])(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/);
  if (!match)
    return false;
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3]);
  return major > 2 || major === 2 && (minor > 2 || minor === 2 && patch >= 1);
}
function usesAsyncPluginCatalog(version) {
  const match = String(version || "").match(/(?:^|[^0-9])(\d+)\.(\d+)\.(\d+)(?:$|[^0-9])/);
  if (!match)
    return false;
  const major = Number(match[1]), minor = Number(match[2]);
  return major > 2 || major === 2 && minor >= 4;
}
async function nativeOpenCodeGoalReservesSession(ctx, sessionID) {
  const version = String(ctx?.app?.version || "");
  const known = /(?:^|[^0-9])[0-9]+\.[0-9]+\.[0-9]+(?:$|[^0-9])/.test(version);
  if (known && !expectsBuiltInGoal(version))
    return false;
  if (typeof ctx?.rpc !== "function")
    return true;
  try {
    const goal = await readCompanionWithDeadline(signal => ctx.rpc(nativeGoalRPC).get({ sessionID }, { signal }));
    if (goal === null)
      return false;
    if (!goal || typeof goal !== "object" || Array.isArray(goal) ||
        (goal.sessionID !== undefined && goal.sessionID !== sessionID))
      return true;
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
    const type = error?.type || error?.data?.type || error?.error?.type;
    if (type !== "rpc.unavailable")
      return true;
    if (!known || usesAsyncPluginCatalog(version))
      return true;
    if (typeof ctx?.plugin?.list !== "function")
      return expectsBuiltInGoal(ctx?.app?.version);
    try {
      const response = await readCompanionWithDeadline(() => ctx.plugin.list());
      const plugins = Array.isArray(response) ? response : response?.data;
      if (response?.error || response?.data?.error || !Array.isArray(plugins) ||
        plugins.some(plugin => !plugin || typeof plugin !== "object" || Array.isArray(plugin) ||
          (typeof plugin.id !== "string" && typeof plugin.source?.target !== "string")))
        return true;
      return plugins.some((plugin) => plugin?.id === "opencode.goal");
    } catch {
      return true;
    }
  }
}
async function byBraweGoalPluginInstalled(ctx) {
  if (!/(?:^|[^0-9])[0-9]+\.[0-9]+\.[0-9]+(?:$|[^0-9])/.test(String(ctx?.app?.version || "")) || usesAsyncPluginCatalog(ctx?.app?.version))
    return true;
  if (typeof ctx?.plugin?.list !== "function")
    return true;
  try {
    const response = await readCompanionWithDeadline(() => ctx.plugin.list());
    const plugins = Array.isArray(response) ? response : response?.data;
    if (response?.error || response?.data?.error || !Array.isArray(plugins) ||
        plugins.some(plugin => !plugin || typeof plugin !== "object" || Array.isArray(plugin) ||
          (typeof plugin.id !== "string" && typeof plugin.source?.target !== "string")))
      return true;
    return plugins.some((plugin) => plugin?.id === "@bybrawe/opencode-goal" || plugin?.source?.target === "@bybrawe/opencode-goal" || String(plugin?.source?.target || "").startsWith("@bybrawe/opencode-goal@"));
  } catch {
    return true;
  }
}

// src/source/opencode2/native-runtime.js
init_jobs();

// src/source/core/schedule-syntax.js
function removeBooleanFlag(input, flag) {
  const pattern = new RegExp(`(^|\\s)${flag.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}(?=\\s|$)`, "i");
  const found = pattern.test(input);
  return {
    found,
    value: String(input || "").replace(pattern, " ").replace(/\s+/g, " ").trim()
  };
}
function firstToken(input) {
  const match = String(input || "").trim().match(/^(\S+)(?:\s+([\s\S]*))?$/);
  return match ? { token: match[1], rest: String(match[2] || "").trim() } : { token: "", rest: "" };
}
function inferredMode(intervalMs, maxRuns) {
  if (Number(maxRuns || 0) === 1 && Number(intervalMs || 0) > 0)
    return "once";
  return Number(intervalMs || 0) === 0 ? "idle" : "interval";
}
function normalizeLoopScheduleArgs(raw, defaults = {}) {
  const overlap = removeBooleanFlag(String(raw || "").trim(), "--allow-goal-overlap");
  let input = overlap.value;
  const nextDefaults = { ...defaults };
  let scheduleMode = defaults.scheduleMode;
  let scheduleSyntax = "legacy";
  const first = firstToken(input);
  const keyword = first.token.toLowerCase();
  if (keyword === "idle") {
    nextDefaults.intervalMs = 0;
    nextDefaults.immediate = true;
    scheduleMode = "idle";
    scheduleSyntax = "idle";
    input = first.rest;
  } else if (keyword === "every" || keyword === "after" || keyword === "in") {
    const duration = firstToken(first.rest);
    const intervalMs = parseDuration(duration.token);
    if (intervalMs === null) {
      return {
        ok: false,
        error: `Invalid ${keyword} schedule. Example: /loop ${keyword === "every" ? "every" : "after"} 5m continue the project`
      };
    }
    nextDefaults.intervalMs = intervalMs;
    nextDefaults.immediate = false;
    input = duration.rest;
    if (keyword === "every") {
      scheduleMode = intervalMs === 0 ? "idle" : "interval";
      scheduleSyntax = "every";
    } else {
      nextDefaults.maxRuns = 1;
      scheduleMode = "once";
      scheduleSyntax = "after";
    }
  } else {
    const duration = parseDuration(first.token);
    if (duration !== null) {
      scheduleMode = duration === 0 ? "idle" : "interval";
    } else if (nextDefaults.intervalMs === undefined || nextDefaults.intervalMs === null) {
      nextDefaults.intervalMs = 0;
      nextDefaults.immediate = nextDefaults.immediate ?? true;
      scheduleMode = "idle";
      scheduleSyntax = "idle-shorthand";
    } else {
      scheduleMode = scheduleMode || inferredMode(nextDefaults.intervalMs, nextDefaults.maxRuns);
    }
  }
  return {
    ok: true,
    args: input,
    defaults: nextDefaults,
    scheduleMode: scheduleMode || inferredMode(nextDefaults.intervalMs, nextDefaults.maxRuns),
    scheduleSyntax,
    allowGoalOverlap: overlap.found || defaults.allowGoalOverlap === true
  };
}

// src/source/opencode2/commands.js
var OPENCODE_LOOP_V2_PRESET_NAMES = Object.freeze([
  "loop-dev",
  "loop-testfix",
  "loop-compact",
  "loop-progress",
  "loop-safe-dev",
  "loop-command",
  "loop-cmd",
  "loop-prompt",
  "loop-ask",
  "loop-shell"
]);
var OPENCODE_LOOP_V2_COMMANDS = Object.freeze({
  loop: Object.freeze({
    description: "Start an OpenCode auto-continue loop. Usage: /loop 5m <task>",
    template: "OpenCode Loop local command handled. Reply exactly: OK."
  }),
  "loop-pause": Object.freeze({
    description: "Pause OpenCode Loop jobs.",
    template: "OpenCode Loop pause command handled locally. Reply exactly: OK."
  }),
  "loop-resume": Object.freeze({
    description: "Resume OpenCode Loop jobs.",
    template: "OpenCode Loop resume command handled locally. Reply exactly: OK."
  }),
  "loop-stop": Object.freeze({
    description: "Stop OpenCode Loop jobs.",
    template: "OpenCode Loop stop command handled locally. Reply exactly: OK."
  }),
  "loop-remove": Object.freeze({
    description: "Remove OpenCode Loop jobs.",
    template: "OpenCode Loop remove command handled locally. Reply exactly: OK."
  }),
  "loop-clear": Object.freeze({
    description: "Clear all OpenCode Loop jobs.",
    template: "OpenCode Loop clear command handled locally. Reply exactly: OK."
  }),
  "loop-status": Object.freeze({
    description: "View Loop status in the local TUI or Desktop dashboard (no queued message).",
    template: "OpenCode Loop status command handled locally. Reply exactly: OK."
  }),
  "loop-now": Object.freeze({
    description: "Run matching OpenCode Loop jobs on the next idle boundary.",
    template: "OpenCode Loop run-now command handled locally. Reply exactly: OK."
  }),
  "loop-export": Object.freeze({
    description: "Export OpenCode Loop state for the current session.",
    template: "OpenCode Loop export command handled locally. Reply exactly: OK."
  }),
  "loop-help": Object.freeze({
    description: "Show the native OpenCode 2 Loop command help.",
    template: "OpenCode Loop help command handled locally. Reply exactly: OK."
  }),
  "loop-doctor": Object.freeze({
    description: "Show native OpenCode 2 Loop diagnostics.",
    template: "OpenCode Loop doctor command handled locally. Reply exactly: OK."
  }),
  "loop-logs": Object.freeze({
    description: "Show recent native OpenCode 2 Loop runtime events.",
    template: "OpenCode Loop logs command handled locally. Reply exactly: OK."
  })
});
function commandArguments(input) {
  const prompt = input?.prompt;
  if (typeof prompt?.text === "string")
    return prompt.text.trim();
  if (typeof input?.arguments === "string")
    return input.arguments.trim();
  return "";
}
function registerOpenCode2LoopCommands(draft, options = {}) {
  if (!draft || typeof draft !== "object") {
    throw new Error("OpenCode 2 command transform draft is unavailable");
  }
  if (typeof draft.add === "function") {
    const execute = options.execute;
    if (typeof execute !== "function") {
      throw new Error("OpenCode 2 command draft.add requires a local Loop command executor");
    }
    for (const [name, definition] of Object.entries(OPENCODE_LOOP_V2_COMMANDS)) {
      draft.add({
        name,
        description: definition.description,
        execute: async (input) => await execute({
          name,
          sessionID: input?.sessionID,
          arguments: commandArguments(input),
          delivery: input?.delivery
        })
      });
    }
    return;
  }
  if (typeof draft.update === "function") {
    for (const [name, definition] of Object.entries(OPENCODE_LOOP_V2_COMMANDS)) {
      draft.update(name, (command) => {
        command.template = definition.template;
        command.description = definition.description;
      });
    }
    return;
  }
  throw new Error("OpenCode 2 command transform exposes neither add() nor update()");
}
function parseOpenCode2LoopCommandText(value) {
  if (typeof value !== "string")
    return;
  for (const [name, definition] of Object.entries(OPENCODE_LOOP_V2_COMMANDS)) {
    const template = definition.template;
    if (value === template)
      return Object.freeze({ name, arguments: "" });
    if (!value.startsWith(`${template}

`))
      continue;
    return Object.freeze({
      name,
      arguments: value.slice(template.length + 2).trim()
    });
  }
  return;
}

// src/source/opencode2/native-runtime.js
init_state();
init_process();

// src/source/opencode2/status.js
init_jobs();
function dueAt(job, current) {
  if (Number(job?.runNowRequestedAt || 0) > 0)
    return current;
  const intervalMs = Math.max(0, Number(job?.intervalMs || 0));
  const lastRunAt = Number(job?.lastRunAt || 0);
  if (intervalMs === 0)
    return current;
  if (lastRunAt > 0)
    return lastRunAt + intervalMs;
  if (job?.immediate === false) {
    const createdAt = Date.parse(job?.createdAt || "");
    return (Number.isFinite(createdAt) ? createdAt : current) + intervalMs;
  }
  return current;
}
function formatOpenCode2LoopStatus(state, current = Date.now(), options = {}) {
  const jobs = Array.isArray(state?.jobs) ? state.jobs : [];
  const availability={reserved:Boolean(options.liveReserved||jobs.some(job=>job.v2Run)),streamAvailable:options.streamAvailable!==false};
  const lines = jobs.length ? jobs.map((job, index) => {
    const schedule=describeScheduleState(job,current,availability);
    const flags = [
      isGoalJob(job) ? `goal:${goalStatusText(job)}` : undefined,
      ({reserved:"admission-reserved",runnable:"scheduled"}[sidebarJobState(job,availability)] || sidebarJobState(job,availability)),
      Number(job.runNowRequestedAt || 0) > 0 ? "run-now" : undefined,
      job.safe ? "safe" : undefined,
      job.askNever ? "ask-never" : undefined,
      job.noOverlap ? "no-overlap" : undefined,
      job.checkpointOnly ? "checkpoint-only" : undefined,
      job.gitCheckpoint ? "git-checkpoint" : undefined,
      job.untilChecklistComplete ? "checklist-stop:" + (job.progressFile || "missing-file") : undefined,
      job.pauseReason ? "reason:" + job.pauseReason : undefined,
      job.lastChecklistError ? "checklist-error:" + job.lastChecklistError : undefined,
      !job.maxRuns && !job.maxRuntimeMs && !job.until && !job.stopFile && !job.untilChecklistComplete ? "unlimited" : undefined
    ].filter(Boolean).join(",");
    return `${index + 1}. ${job.id}${job.name ? ` (${job.name})` : ""}: ${jobLabel(job)} | runs=${job.runCount || 0} | failures=${job.failureCount || 0} | ${schedule} | ${flags}${describeLastFinalization(job) ? " | " + describeLastFinalization(job) : ""}`;
  }) : ["No active loop jobs."];
  return Object.freeze({
    jobs,
    text: `OpenCode loop status:
${lines.join(`
`)}${jobs.length ? `
Host controls: run /loop-stop <name-or-id> or /loop-clear to stop jobs; asking the model to print those commands does not execute them.` : ""}`
  });
}

// src/source/opencode2/native-policy.js
init_process();
init_job_workspace();
import { stat } from "fs/promises";
import path8 from "path";

// src/source/runtime/checklist-completion.js
import { promises as fs4, constants } from "fs";
import path7 from "path";
import { createHash as createHash2 } from "crypto";
var MAX_CHECKLIST_BYTES = 256000;
var EXCLUDED_PROJECT_DIRS = new Set([".opencode", ".git", "node_modules"]);
function unavailable(reason) {
  return { status: "unavailable", reason, total: 0, pending: 0 };
}
function summarizeTaskChecklist(markdown) {
  let total = 0
  let pending = 0
  let fence = null
  let comment = false

  for (const original of String(markdown || "").replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    // Fenced content is literal: HTML comments inside examples cannot affect
    // subsequent project tasks. Quoted examples likewise have no comment state.
    const raw = original.trimStart()
    const rawMarker = raw.match(/^(\x60{3,}|~{3,})(.*)$/)
    const rawFence = original.length - raw.length <= 3 && rawMarker
    if (fence) {
      if (rawFence && rawFence[1][0] === fence.marker && rawFence[1].length >= fence.length && !rawFence[2].trim()) fence = null
      continue
    }
    if (!comment) {
      if (/^\s*>/.test(original)) continue
      if (rawFence) {
        fence = { marker: rawFence[1][0], length: rawFence[1].length }
        continue
      }
    }
    // Only project tasks count, never examples in HTML comments.
    let line = ""
    let offset = 0
    while (offset < original.length) {
      if (comment) {
        const end = original.indexOf("-->", offset)
        if (end < 0) break
        comment = false
        offset = end + 3
      } else {
        const start = original.indexOf("<!--", offset)
        if (start < 0) {
          line += original.slice(offset)
          break
        }
        line += original.slice(offset, start)
        comment = true
        offset = start + 4
      }
    }

    const trimmed = line.trimStart()
    const indentation = line.length - trimmed.length
    const marker = trimmed.charAt(0)
    let markerSize = 0
    if (marker === "~" || marker.charCodeAt(0) === 96) {
      while (trimmed.charAt(markerSize) === marker) markerSize++
    }
    if (indentation <= 3 && markerSize >= 3) {
      fence = { marker, length: markerSize }
      continue
    }
    // A quoted example must not be mistaken for an actionable checkbox.
    if (/^\s*>/.test(line)) continue
    const match = line.match(/^\s{0,24}(?:[-+*]|[0-9]{1,9}[.)])\s+\[([ xX])\](?:\s|$)/)
    if (!match) continue
    total++
    if (match[1] === " ") pending++
  }

  // An incomplete block may hide unchecked tasks. Never claim completion
  // while its boundaries are unresolved.
  if (comment || fence) return { status: "unavailable", reason: "unclosed-markdown-block", total, pending }
  return { status: total === 0 ? "unavailable" : pending === 0 ? "complete" : "pending",
    reason: total === 0 ? "no-task-checkboxes" : "",
    total, pending }
}
async function inspectTaskChecklist(directory, progressFile) {
  const name = String(progressFile || "").trim();
  if (!name || name.includes("\x00"))
    return unavailable("missing-progress-file");
  if (path7.isAbsolute(name) || path7.win32.isAbsolute(name))
    return unavailable("absolute-path");
  const root = path7.resolve(directory);
  const target = path7.resolve(root, name);
  const relative = path7.relative(root, target);
  if (!relative || relative === ".." || relative.startsWith(".." + path7.sep) || path7.isAbsolute(relative)) {
    return unavailable("outside-project");
  }
  const parts = relative.split(path7.sep);
  if (parts.some((part) => EXCLUDED_PROJECT_DIRS.has(part.toLowerCase())))
    return unavailable("control-plane-path");
  try {
    // Check every component before and after the bounded byte snapshot.
    const observe=async()=>{
      const rootInfo=await fs4.lstat(root);
      if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw new Error("unsafe-project-root");
      const entries=[rootInfo];
      let current=root;
      for(const [index,part] of parts.entries()){
        current=path7.join(current,part);
        const info=await fs4.lstat(current);
        if(info.isSymbolicLink())throw new Error("symlink-path");
        if(index<parts.length-1&&!info.isDirectory())throw new Error("invalid-parent");
        if(index===parts.length-1){
          if(!info.isFile())throw new Error("not-regular-file");
          if(info.size>MAX_CHECKLIST_BYTES)throw new Error("file-too-large");
        }
        entries.push(info);
      }
      return entries;
    };
    const before=await observe();
    const bytes=await readLoopShardBytes(target,MAX_CHECKLIST_BYTES);
    const after=await observe();
    if(before.length!==after.length||before.some((info,index)=>{
      const next=after[index];
      return !next||info.dev!==next.dev||info.ino!==next.ino||
        (index===before.length-1&&(info.size!==next.size||info.mtimeMs!==next.mtimeMs||info.ctimeMs!==next.ctimeMs||bytes.length!==next.size));
    }))return unavailable("file-changed-during-read");
    let content;
    try{content=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);}
    catch{return unavailable("invalid-utf8");}
    return {...summarizeTaskChecklist(content),digest:createHash2("sha256").update(bytes).digest("hex")};
  } catch (error) {
    return unavailable(["unsafe-project-root","symlink-path","invalid-parent","not-regular-file","file-too-large"].includes(error?.message)?error.message:error?.code==="ENOENT"?"file-missing":error?.code==="ELOOP"?"symlink-path":"file-unreadable");
  }
}

// src/source/opencode2/native-policy.js
function createNativeJobPolicy(options = {}) {
  const now = options.now || Date.now;
  const run = options.runShellCommand || runShellCommand;
  const workspace = options.workspace || createJobWorkspaceRuntime({ toast: async () => {} });
  function pause(job, reason, failed = false) {
    job.paused = true;
    job.pauseReason = reason;
    if (failed)
      job.failureCount = (job.failureCount || 0) + 1;
    return false;
  }
  async function shell(scope, job, command, phase) {
    if (job.safe && dangerousShell(command)) {
      return { code: -1, stdout: "", stderr: `Blocked ${phase} by --safe command guard`, blocked: true };
    }
    const result = await run(command, scope.directory, Math.max(1, Number(job.timeoutMs) || 120000));
    await appendLoopLog(scope.directory, `v2-${phase}`, {
      sessionID: scope.sessionID,
      job: job.name || job.id,
      code: result.code,
      output: String(result.stdout || "").slice(-8000),
      error: String(result.stderr || "").slice(-8000)
    });
    return result;
  }
  async function checkStop(scope, job) {
    const created = Date.parse(job.createdAt);
    if (job.maxRuntimeMs > 0 && Number.isFinite(created) && now() - created >= job.maxRuntimeMs) {
      job.enabled = false;
      return pause(job, "max-runtime");
    }
    if (job.stopFile) {
      try {
        await stat(path8.resolve(scope.directory, job.stopFile));
        job.enabled = false;
        return pause(job, "stop-file");
      } catch (error) {
        if (error?.code !== "ENOENT")
          throw error;
      }
    }
    if (await workspace.untilReached(scope.directory, job)) {
      job.enabled = false;
      return pause(job, "until-reached");
    }
    if (job.untilChecklistComplete) {
      const checklist = await inspectTaskChecklist(scope.directory, job.progressFile);
      job.checklistStatus = { status: checklist.status, total: checklist.total, pending: checklist.pending };
      if (checklist.status === "unavailable") {
        job.lastChecklistError = checklist.reason;
        return pause(job, "checklist-unavailable");
      }
      delete job.lastChecklistError;
      if (checklist.status === "complete" && (!job.verifyCommand || job.lastVerifyAt > 0 && job.lastVerifyCode === 0 && job.lastVerifyChecklistDigest === checklist.digest)) {
        job.enabled = false;
        job.checklistCompletedAt = now();
        return pause(job, "checklist-complete");
      }
    }
    return true;
  }
  async function prepare(scope, job, isCurrent = () => true) {
    if (!await checkStop(scope, job) || !await isCurrent())
      return false;
    if (job.dryRun)
      return true;
    if (job.preflightCommand) {
      const result = await shell(scope, job, job.preflightCommand, "preflight");
      job.lastPreflightCode = result.code;
      if (result.code !== 0)
        return pause(job, "preflight-failed", true);
    }
    if (!await isCurrent())
      return false;
    if (job.branch) {
      await workspace.ensureBranch(scope.directory, job, undefined, scope.sessionID, isCurrent)
      if (!await isCurrent()) return false
      if (!job.branchDone) return pause(job, "branch-unavailable", true)
    }
    return Boolean(await isCurrent())
  }
  async function finish(scope, job, isCurrent = () => true) {
    if (!await isCurrent() || job.dryRun) return "review";
    if (job.verifyCommand) {
      // A passing command may only attest to the checklist it started with.
      // Invalidate older proof before entering an asynchronous verification.
      delete job.lastVerifyChecklistDigest;
      const before = job.untilChecklistComplete ? await inspectTaskChecklist(scope.directory, job.progressFile) : undefined;
      if (!await isCurrent()) return "review";
      if (before?.status === "unavailable") {
        job.lastChecklistError = before.reason;
        pause(job, "checklist-unavailable");
        return "checklist-unavailable";
      }
      const result = await shell(scope, job, job.verifyCommand, "verify");
      if (!await isCurrent()) return "review";
      job.lastVerifyCode = result.code;
      job.lastVerifyAt = now();
      job.lastVerifyOutput = `${result.stdout || ""}
${result.stderr || ""}`.trim().slice(-8000);
      if (result.code !== 0) {
        delete job.lastVerifyChecklistDigest;
        job.failureCount = (job.failureCount || 0) + 1;
        if (result.blocked || result.timedOut || result.outputTruncated || job.pauseOnVerifyFail || job.maxFailures > 0 && job.failureCount >= job.maxFailures)
          pause(job, "verification-failed");
        return "verification-failed";
      }
      job.failureCount = 0;
      if (job.untilChecklistComplete) {
        const verified = await inspectTaskChecklist(scope.directory, job.progressFile);
        if (!await isCurrent()) return "review";
        if (!before || verified.status === "unavailable" || before.digest !== verified.digest) {
          delete job.lastVerifyChecklistDigest;
          pause(job, "checklist-changed-during-verification");
          return "checklist-changed-during-verification";
        }
        job.lastVerifyChecklistDigest = verified.digest;
      }
    }
    if (!await isCurrent()) return "review";
    if (job.postrunCommand) {
      const result = await shell(scope, job, job.postrunCommand, "postrun");
      if (!await isCurrent()) return "review";
      job.lastPostrunCode = result.code;
      if (result.code !== 0) {
        pause(job, "postrun-failed", true);
        return "postrun-failed";
      }
    }
    if (!await isCurrent()) return "review";
    const checkpoint=await workspace.createCheckpoint(scope.directory,scope.sessionID,job,undefined,isCurrent);
    if (!await isCurrent() || checkpoint==="review") return "review";
    if (checkpoint==="failed") {
      pause(job,"checkpoint-failed",true);
      return "checkpoint-failed";
    }
    return "finalized";
  }

  async function notify(scope, job, reason) {
    if (!job.notifyCommand || job.dryRun)
      return;
    const literal = (value) => String(value || "").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 160);
    const command = String(job.notifyCommand).replace(/\{reason\}/g, literal(reason)).replace(/\{job\}/g, literal(job.name || job.id));
    await shell(scope, job, command, "notify");
  }
  return {
    pause,
    checkStop,
    prepare,
    finish,
    notify,
    shell,
    buildPrompt: workspace.buildPrompt,
    snapshotPaths: workspace.snapshotPaths,
    watchChanged: workspace.watchChanged
  };
}

// src/source/opencode2/native-runtime.js
var PREFIX = "AUTONOMOUS OPENCODE LOOP ITERATION. Continue the configured task now. Do not explain the /loop command. Work directly on the configured task.";
var result = (detail = {}) => ({ handled: true, dispatched: false, ...detail });
var id = () => `msg_loop_${randomUUID2().replaceAll("-", "")}`;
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

async function sendNativeLoopReport(report, request, stillCurrent = () => true) {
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

function createNativeLoopRuntime(options = {}) {
  if (typeof options.prompt !== "function")
    throw new TypeError("Native Loop requires prompt()");
  const now = options.now || Date.now;
  const setTimer = options.setTimer || setTimeout;
  const clearTimer = options.clearTimer || clearTimeout;
  const policy = createNativeJobPolicy({ ...options, now });
  const scopes = new Map;
  let disposed = false;
  let eventStreamLost = false;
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
  const read = (scope) => readState(scope.directory, scope.sessionID);
  const save = (scope, state) => writeState(scope.directory, scope.sessionID, state);
  const report = (error) => {
    try {
      options.onError?.(error);
    } catch {}
  };
  async function goalReserves(scope) {
    try {
      if ((typeof options.dedicatedGoalInstalled !== "function" || await options.dedicatedGoalInstalled()) && await nativeGoalReservesSession(scope.directory, scope.sessionID))
        return true;
      return typeof options.nativeGoalReservesSession === "function" ? Boolean(await options.nativeGoalReservesSession(scope.sessionID)) : false;
    } catch (error) {
      report(error);
      return true;
    }
  }
  function deferForGoal(scope) {
    clear(scope, "timer");
    clear(scope, "companionTimer");
    if (eventStreamLost || !current(scope))
      return;
    scope.goalRetryDelay = Math.min(30000, Math.max(1000, (scope.goalRetryDelay || 500) * 2));
    const timer = setTimer(() => {
      if (scope.companionTimer !== timer) return;
      delete scope.companionTimer;
      return enqueue(scope, () => advance(scope)).catch(report);
    }, scope.goalRetryDelay);
    scope.companionTimer = timer;
    scope.companionTimer?.unref?.();
  }
  function enqueue(scope, task) {
    const pending = scope.queue.catch(() => {}).then(async () => {
      if (!current(scope))
        return result({ reason: "disposed" });
      if (typeof options.scopeAllowed === "function" && !await options.scopeAllowed(scope)) {
        suspendSession(scope.sessionID);
        return result({ accepted: false, reason: "session-location-mismatch", error: "Native session location cannot be verified for this project/worktree." });
      }
      return current(scope) ? task() : result({ reason: "disposed" });
    });
    scope.queue = pending.catch(report);
    return pending;
  }
  function clear(scope, field) {
    if (scope[field] !== undefined)
      clearTimer(scope[field]);
    delete scope[field];
  }
  function eligible(job) {
    return job.enabled !== false && !job.paused && !(job.maxRuns > 0 && (job.runCount || 0) >= job.maxRuns);
  }
  function dueAt(job) {
    if (job.runNowRequestedAt > 0)
      return now();
    if (job.resumeOnFailure === true && Number.isFinite(job.retryNotBefore) && job.retryNotBefore > 0) return job.retryNotBefore;
    if (job.watchPaths?.length && !job.watchTriggered)
      return Infinity;
    if (job.lastRunAt > 0)
      return job.lastRunAt + Math.max(0, job.intervalMs || 0);
    return job.immediate === false ? Date.parse(job.createdAt) + Math.max(0, job.intervalMs || 0) : now();
  }
  function blocked(job) {
    const kind = actionKind(job.action, job);
    if (kind === "goal")
      return ["Use the native @bybrawe/opencode-goal /goal workflow; legacy Loop Goal state is not silently converted."];
    if (!["prompt", "command", "compact", "shell"].includes(kind))
      return ["unsupported action kind"];
    if (kind === "command" && (typeof options.command !== "function" || typeof options.wait !== "function"))
      return ["native command and wait capabilities are required"];
    if ((kind === "compact" || job.compactEveryRuns > 0 || job.compactEveryMs > 0) && typeof options.compact !== "function")
      return ["native compaction capability is required"];
    if (kind === "shell" && typeof options.shell !== "function")
      return ["native shell capability is required"];
    if (job.noOverlap === false)
      return ["Native V2 sessions are serialized; remove --allow-overlap."];
    return [];
  }
  async function schedule(scope) {
    clear(scope, "timer");
    if (eventStreamLost || !current(scope) || scope.busy || scope.active || scope.compaction || scope.backgroundPending)
      return;
    const state = await read(scope);
    if (eventStreamLost || !current(scope) || scope.busy || scope.active || scope.compaction || scope.backgroundPending)
      return;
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
      if (!eligible(job) || job.v2Run || blocked(job).length)
        continue;
      if (job.watchPaths?.length || job.stopFile || job.until)
        delay = Math.min(delay, 1000);
      if (job.untilChecklistComplete)
        delay = Math.min(delay, 5000);
      const due = dueAt(job);
      if (due > now())
        delay = Math.min(delay, due - now());
      else if (Number.isFinite(due))
        delay = Math.min(delay, 250);
      const expiresAt = Date.parse(job.createdAt) + Number(job.maxRuntimeMs);
      if (job.maxRuntimeMs > 0 && Number.isFinite(expiresAt))
        delay = Math.min(delay, Math.max(1, expiresAt - now()));
    }
    if (!Number.isFinite(delay))
      return;
    const timer = setTimer(() => {
      if (scope.timer !== timer) return;
      delete scope.timer;
      return enqueue(scope, () => advance(scope)).catch(report);
    }, Math.max(1, Math.min(delay, 2147483647)));
    scope.timer = timer;
    scope.timer?.unref?.();
  }
  async function note(scope, name, detail = {}) {
    await appendLoopLog(scope.directory, `v2-native-${name}`, { sessionID: scope.sessionID, ...detail });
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
    const epoch = scope.epoch;
    const isCurrent = () => !eventStreamLost && current(scope) && scope.epoch === epoch && !scope.busy && !scope.compaction && !scope.backgroundPending;
    let request;
    if (kind === "prompt")
      request = { sessionID: scope.sessionID, id: id(), text: "", delivery: "queue", metadata: { opencode_loop_v2: true, opencode_loop_job: job.id } };
    else if (kind === "compact" || kind === "cadence")
      request = { sessionID: scope.sessionID, id: id(), delivery: "queue" };
    else if (kind === "shell")
      request = { sessionID: scope.sessionID, id: id(), command: String(job.action).replace(/^[!$]\s*/, ""), timeoutMs: job.timeoutMs };
    else {
      const [name, text] = splitFirst(String(job.action).replace(/^\/+/, ""));
      request = { sessionID: scope.sessionID, command: name, arguments: text || "", delivery: "queue" };
    }
    if (!isCurrent())
      return result({ reason: "foreground-or-compaction" });
    if (await goalReserves(scope)) {
      deferForGoal(scope);
      return result({ reason: "goal-owns-session" });
    }
    if (!isCurrent()) return result({reason:"foreground-or-compaction"});
    if (job.dryRun) {
      if (kind === "prompt") request.text = `${PREFIX}\n\n${await policy.buildPrompt(scope.directory, job)}`;
      if (!isCurrent()) return result({ reason: "foreground-or-compaction" });
      policy.pause(job, "dry-run");
      if (!isCurrent() || !await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[job.id]})) {
          await schedule(scope);
          return result({reason:"pre-dispatch-state-conflict"});
        }
        await schedule(scope);
      return result({ dryRun: true, request });
    }
    if (kind === "shell" && job.safe) {
      await Promise.resolve().then(() => init_job_workspace());
      if (dangerousShell(request.command)) {
        policy.pause(job, "unsafe-shell", true);
        if (!isCurrent() || !await writeState(scope.directory,scope.sessionID,state,{expectedJobs:[job.id]})) {
          await schedule(scope);
          return result({reason:"pre-dispatch-state-conflict"});
        }
        await schedule(scope);
        return result({ reason: "unsafe-shell" });
      }
    }
    const run = {
      id: request.id || id(),
      jobID: job.id,
      kind,
      createdAt: now(),
      delivered: false,
      previous: { runCount: job.runCount || 0, lastRunAt: job.lastRunAt || 0, enabled: job.enabled }
    };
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
      await note(scope, "admission-conflict", { jobID: run.jobID });
      await schedule(scope);
      return result({ reason: "admission-conflict" });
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
      await note(scope, "admitted", { jobID: job.id, kind, inboxID: run.inboxID, runCount: job.runCount });
      if (!eventStreamLost && current(scope) && job.timeoutMs > 0) {
        scope.deadline = setTimer(() => enqueue(scope, () => scope.active === run ? pauseActive(scope, "timeout-waiting-for-host-boundary") : result()).catch(report), Math.min(job.timeoutMs, 2147483647));
        scope.deadline?.unref?.();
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
        run.shellFinished = true;
        if (response.status !== "exited" || typeof response.exit !== "number" || response.exit !== 0)
          return settleFailedShell(scope, run);
        return finish(scope);
      }
      return result({ dispatched: true, job, kind, request });
    } catch (error) {
      if (!invoked) {
        // No native call escaped this runtime. Do not strand a reservation
        // solely because a foreground hook changed the dispatch gate.
        if (scope.active===run) delete scope.active;
        return withdrawPreparation(scope,run,"admission-withdrawn-before-invocation",true);
      }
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
    return typeof run?.id==="string" && /^msg_loop_[0-9a-f]{32}$/.test(run.id) &&
      run.ownerHost===loopOwnerHostname() &&
      Number.isSafeInteger(run.ownerPID) && run.ownerPID>0 &&
      run.ownerPID<=2147483647 && run.ownerPID!==process.pid;
  }

  function unstartedOwnerCandidate(job) {
    const run=job?.v2Run;
    return run?.status==="admitting" && run.phase==="reserved" && localReservationOwner(run);
  }

  function reservationOwnerGone(run) {
    if (!localReservationOwner(run)) return false;
    try { process.kill(run.ownerPID,0); return false; }
    catch (error) { return error?.code==="ESRCH"; }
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

  async function advance(scope) {
    if (eventStreamLost) return result({ reason: "event-stream-unavailable" });
    if (!current(scope) || scope.busy || scope.compaction || scope.active || scope.backgroundPending)
      return result({ reason: "host-not-idle" });
    const epoch = scope.epoch;
    const state = await read(scope);
    clear(scope, "companionTimer");
    if (eventStreamLost || !current(scope) || scope.epoch !== epoch || scope.busy || scope.compaction || scope.active || scope.backgroundPending)
      return result({ reason: "host-not-idle" });
    const unresolved = (state.jobs || []).filter((job) => job.v2Run);
    if (unresolved.length) {
      const idle=()=>!eventStreamLost&&current(scope)&&scope.epoch===epoch&&!scope.busy&&!scope.compaction&&!scope.active&&!scope.admissionPending&&!scope.backgroundPending;
      if (await recoverUnstartedReservation(scope,state,idle)) {
        await schedule(scope);
        return result({reason:"abandoned-before-preparation"});
      }
      await schedule(scope);
      return result({reason:"persisted-admission-reserved",unresolved:unresolved.length});
    }
    if (!(state.jobs || []).some(eligible))
      return result();
    if (await goalReserves(scope)) {
      deferForGoal(scope);
      return result({ reason: "goal-owns-session" });
    }
    delete scope.goalRetryDelay;
    // Rotate eligible jobs, retaining stored list order for selectors.
    const candidates=[...(state.jobs||[])].sort((a,b)=>{
      const ar=Number(a.runNowRequestedAt)||0,br=Number(b.runNowRequestedAt)||0;
      if (Boolean(ar)!==Boolean(br)) return ar?-1:1;
      if (ar&&br&&ar!==br) return ar-br;
      return (Number(a.lastRunAt)||0)-(Number(b.lastRunAt)||0) ||
        (Number(a.runCount)||0)-(Number(b.runCount)||0);
    });
    for (const job of candidates) {
      if (!eligible(job))
        continue;
      if (blocked(job).length)
        continue;
      if (job.watchPaths?.length && await policy.watchChanged(scope.directory, job))
        job.watchTriggered = true;
      const safe = () => !eventStreamLost && current(scope) && !scope.busy && !scope.compaction && !scope.active && !scope.backgroundPending && scope.epoch === epoch;
      if (!safe())
        return result({ reason: "foreground-or-compaction" });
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
      if (dueAt(job) > now())
        continue;
      const kind = actionKind(job.action, job);
      const cadence = kind !== "compact" && job.runCount > 0 && (job.compactEveryRuns > 0 && job.runCount - (job.lastCompactRunCount || 0) >= job.compactEveryRuns || job.compactEveryMs > 0 && now() - (job.lastCompactAt || Date.parse(job.createdAt)) >= job.compactEveryMs);
      return dispatch(scope, state, job, cadence ? "cadence" : kind);
    }
    await schedule(scope);
    return result();
  }
  async function command(scope, event) {
    if (eventStreamLost && (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name) || ["loop-now", "loop-resume"].includes(event.name))) {
      return result({ accepted: false, error: "Loop event stream unavailable. Reload OpenCode and review unresolved admissions before starting or resuming work." });
    }
    const readOnly=["loop-status","loop-export"].includes(event.name);
    const state = readOnly ? await peekState(scope.directory,scope.sessionID) : await read(scope);
    if (eventStreamLost && (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name) || ["loop-now", "loop-resume"].includes(event.name))) return result({ accepted: false, error: "Loop event stream unavailable; reload OpenCode." });
    const target = String(event.arguments || "").trim() || "all";
    if (event.name === "loop" || OPENCODE_LOOP_V2_PRESET_NAMES.includes(event.name)) {
      const defaults = event.name === "loop" ? {} : presetDefaults(event.name);
      const normalized = normalizeLoopScheduleArgs(event.arguments || "", defaults);
      if (!normalized.ok)
        return result({ accepted: false, error: normalized.error });
      if (normalized.allowGoalOverlap)
        return result({ accepted: false, error: "Native Goal session reservation cannot be overridden; use another session." });
      const parsed = parseLoopArgs(normalized.args, normalized.defaults, true);
      if (!parsed.ok)
        return result({ accepted: false, error: parsed.error });
      parsed.job.scheduleMode = normalized.scheduleMode;
      parsed.job.scheduleSyntax = normalized.scheduleSyntax;
      if (normalized.scheduleSyntax === "after") {
        parsed.job.immediate = false;
        parsed.job.maxRuns = 1;
      }
      applyTestfixPreset(parsed.job, defaults);
      if (parsed.job.resumeOnFailure === true && actionKind(parsed.job.action, parsed.job) !== "prompt") return result({accepted:false,error:"--resume-on-failure requires a native prompt job."});
      const blockers = blocked(parsed.job);
      if (blockers.length)
        return result({ accepted: false, reason: "unsupported", blockers, error: blockers.join(" ") });
      const job = parsed.job;
      job.name = String(job.name || "default");
      job.createdAt = new Date(now()).toISOString();
      job.lastRunAt = 0;
      if (job.watchPaths?.length)
        job.watchSnapshot = await policy.snapshotPaths(scope.directory, job.watchPaths);
      const jobs = state.jobs || [];
      if (!job.multi && jobs.some((other) => (other.name || "default") === job.name && other.v2Run))
        return result({ accepted: false, error: "Pause/stop the existing in-flight job before replacing it." });
      state.jobs = job.multi ? jobs : jobs.filter((other) => (other.name || "default") !== job.name);
      state.jobs.push(job);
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
      const status = formatOpenCode2LoopStatus(state, now(), {liveReserved:Boolean(scope.active||scope.admissionPending),streamAvailable:!eventStreamLost});
      const text = event.name === "loop-export" ? JSON.stringify(state, null, 2) : status.text;
      if (!current(scope) || (typeof options.scopeAllowed==="function" && !await options.scopeAllowed(scope))) {
        return result({accepted:false,error:"Loop report session location changed."});
      }
      // Status is a read-only query; resume:false still admits a native inbox item.
      if (event.name !== "loop-status") await sendNativeLoopReport(options.report,{sessionID:scope.sessionID,text},()=>current(scope));
      return result({ accepted: true, status });
    }
    if (!["loop-now", "loop-pause", "loop-resume", "loop-stop", "loop-remove", "loop-clear"].includes(event.name))
      return { handled: false };
    if (event.name === "loop-clear" && target.toLowerCase() !== "all") return result({accepted:false,error:"/loop-clear accepts no job selector; use /loop-stop id:<job-id>."});
    const exactID = target.startsWith("id:") ? target.slice(3) : undefined;
    if (exactID !== undefined && (state.jobs || []).filter(job => job.id === exactID).length !== 1) return result({accepted:false,error:"Selected Loop job no longer exists or its identity is ambiguous."});
    const matches = (job, index) => event.name === "loop-clear" || (exactID !== undefined ? job.id === exactID : matchJob(job, target, index));
    // Freeze the selected identities before awaiting a merged state write.
    const selectedIDs = new Set((state.jobs || []).filter(matches).map(job=>job.id));
    const hadUnresolved = (state.jobs || []).some((job) => job.v2Run);
    const touchedIDs=new Set();
    const stopping=["loop-stop","loop-remove","loop-clear"].includes(event.name);
    let count = 0;
    for (const [index, job] of (state.jobs || []).entries()) {
      if (!selectedIDs.has(job.id)) continue;
      // Reject jobs which cannot run without a new user-defined budget/limit.
      if (["loop-now", "loop-resume"].includes(event.name) && (job.v2Run || job.enabled === false || (job.maxRuns > 0 && (job.runCount || 0) >= job.maxRuns) || blocked(job).length)) continue;
      count++;
      touchedIDs.add(job.id);
      if (["loop-pause", "loop-stop", "loop-remove", "loop-clear"].includes(event.name)) {
        const stopping = event.name !== "loop-pause";
        policy.pause(job, stopping && (job.v2Run || scope.active?.jobID === job.id) ? "stop-awaiting-terminal" : "user-paused");
        if (stopping && (job.v2Run || scope.active?.jobID === job.id)) job.stopRequested = true;
      } else if (!job.v2Run) {
        job.paused = false;
        delete job.pauseReason;
        delete job.stopRequested;
        if (event.name === "loop-now" || event.name === "loop-resume")
          job.runNowRequestedAt = Math.max(1, now());
        if (event.name === "loop-resume") job.resumeFailures = 0;
      }
    }
    if (!count) return result({ accepted: false, error: selectedIDs.size ? "Selected jobs are disabled, unsupported by this host, at their run limit, or have unresolved admissions; review them before resuming." : "No matching Loop jobs." });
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
    if (disposed)
      return result({ reason: "disposed" });
    if (event?.kind === "server" && event.action === "disposed") {
      await dispose();
      return result({ disposed: true });
    }
    const scope = scopeFor(event);
    if (!scope)
      return { handled: false };
    if (event.kind === "background") {
      // The 2.4.4 idle hook reports jobs owned by this session and descendants.
      // Only this session's jobs will reliably wake it again; descendant jobs
      // are informational. Never dispatch or verify from inside the idle hook.
      const pending = event.pending === true;
      if (pending && !scope.backgroundPending) scope.epoch++;
      scope.backgroundPending = pending;
      if (pending) clear(scope, "timer");
      return result({ reason: pending ? "waiting-for-background-work" : "background-clear" });
    }
    if (event.kind === "foreground") {
      scope.epoch++;
      scope.busy = true;
      if (scope.active)
        scope.active.foreground = true;
      clear(scope, "timer");
      return result({ reason: "foreground-admission" });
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
      if (["compact", "cadence"].includes(scope.active?.kind) && event.reason === "manual" && event.inputID && event.inputID === scope.active.inboxID)
        scope.active.compactionStarted = true;
      scope.busy = true;
      clear(scope, "timer");
      return result({ reason: "compacting" });
    }
    if (event.kind === "session" && event.action === "status" && ["busy", "retry"].includes(event.status)) {
      if (!scope.busy) scope.epoch++;
      scope.busy = true;
      clear(scope, "timer");
      return result();
    }
    if (event.kind === "session" && event.action === "deleted") {
      scope.deleted = true;
      clear(scope, "timer");
      clear(scope, "deadline");
      clear(scope, "companionTimer");
      scopes.delete(scope.key);
      return result({ disposedScope: true });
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
      if (event.kind === "command" && event.action === "executed")
        return command(scope, event);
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
            await advance(scope);
            return result({ reason: "inbox-cancelled" });
          }
        }
        return result();
      }
      if (event.kind === "shell" && event.action === "uncertain" && scope.active?.kind === "shell" && event.shellID && scope.active.shellID === event.shellID) {
        const run=scope.active;
        return pauseActive(scope,"shell-termination-uncertain",true,()=>!eventStreamLost && current(scope) && scope.active===run);
      }
      if (event.kind === "shell" && event.action === "ended" && scope.active?.kind === "shell" && event.shellID && scope.active.shellID === event.shellID) {
        scope.active.shellFinished = true;
        if (event.status !== "exited" || event.code !== 0) {
          return settleFailedShell(scope, scope.active);
        }
        return finish(scope);
      }
      if (event.kind === "session" && ["error", "failed", "interrupted"].includes(event.action) || event.kind === "compaction" && event.action === "failed") {
        const run = scope.active;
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
        const detail = String(event.error || "").replace(/\s+/g, " ").trim().slice(0, 160);
        const reason = event.kind === "compaction" ? `compaction-failed${detail ? `: ${detail}` : ""}` : event.reason || `${event.kind}-${event.action}`;
        if (!run) {
          await schedule(scope);
          return result({ reason: "unowned-session-error" });
        }
        const resumed = event.kind === "session" && !compactionWasPending && !event.retryBlocked
          ? await resumeFailedActive(scope, run, reason, () => sameBoundary() && scope.active === run, event.retryDelayMs)
          : undefined;
        if (resumed) return resumed;
        const pauseReason = event.retryBlocked ? reason + ": " + event.retryBlocked : reason;
        const paused = await pauseActive(scope, pauseReason, true, sameBoundary);
        if (paused.reason==="pause-conflict") return paused;
        // A session error is not proof of an independent shell/compaction terminal.
        if (run && ((run.kind === "prompt" && run.delivered) || (["compact","cadence"].includes(run.kind) && event.kind === "compaction" && event.action === "failed"))) {
          if (!await releaseOwnedTerminal(scope, run, live => {
            live.lastTerminalAt=now();
            live.lastFinalization=event.kind==="compaction"?"compaction-failed":"execution-failed";
          }, () => sameBoundary() && scope.active===run)) return result({reason:"terminal-release-conflict"});
          if (scope.active===run) delete scope.active;
        }
        if (!scope.active) await schedule(scope);
        return paused;
      }
      if (event.kind === "compaction" && event.action === "ended") {
        if ((scope.compaction?.inputID && event.inputID && scope.compaction.inputID!==event.inputID) ||
            (scope.compaction?.reason && event.reason && scope.compaction.reason!==event.reason)) {
          return result({reason:"stale-compaction-terminal"});
        }
        scope.compaction ||= { ended: false, terminal: false };
        scope.compaction.ended = true;
        if (["compact","cadence"].includes(scope.active?.kind) && scope.active.compactionStarted &&
            event.reason==="manual" && (event.inputID===scope.active.inboxID || (!event.inputID && scope.compaction.inputID===scope.active.inboxID))) scope.active.compactFinished=true;
        if (!scope.compaction.terminal)
          return result({ reason: "awaiting-execution-terminal" });
      } else if (event.kind === "session" && event.action === "idle") {
        if (scope.compaction) {
          scope.compaction.terminal = true;
          if (!scope.compaction.ended)
            return result({ reason: "awaiting-compaction-end" });
        }
      } else if (event.kind === "session" && event.action === "status" && event.status === "idle") {
        if (scope.active || scope.compaction)
          return result({ reason: "awaiting-execution-terminal" });
      } else
        return { handled: false };
      delete scope.compaction;
      scope.busy = false;
      return scope.active ? finish(scope) : advance(scope);
    });
  }
  async function wake(event) {
    const scope = scopeFor(event);
    return scope ? enqueue(scope, () => advance(scope)) : { handled: false };
  }
  function suspendEventStream() {
    if (eventStreamLost || disposed) return;
    eventStreamLost = true;
    for (const scope of scopes.values()) {
      scope.epoch++;
      clear(scope, "timer");
      clear(scope, "deadline");
      clear(scope, "companionTimer");
    }
  }
  async function dispose() {
    if (disposed)
      return false;
    disposed = true;
    for (const scope of scopes.values()) {
      clear(scope, "timer");
      clear(scope, "deadline");
      clear(scope, "companionTimer");
    }
    await Promise.allSettled([...scopes.values()].map((scope) => scope.queue));
    scopes.clear();
    return true;
  }
  return Object.freeze({ onEvent, wake, dispose, suspendSession, suspendEventStream, eventStreamAvailable: () => !eventStreamLost && !disposed, hasAdmission: (sessionID) => [...scopes.values()].some(scope => current(scope) && scope.sessionID === sessionID && Boolean(scope.active || scope.admissionPending)), scheduledCount: () => [...scopes.values()].filter((scope) => scope.timer !== undefined).length });
}

// src/source/runtime/events.js
function record(value) {
  return value && typeof value === "object" ? value : undefined;
}
function text(value) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function envelope(input) {
  const outer = record(input);
  if (!outer)
    return;
  const payload = record(outer.payload);
  if (payload && text(payload.type)) {
    return { directory: text(outer.directory), event: payload };
  }
  const wrappedEvent = record(outer.event);
  if (wrappedEvent && text(wrappedEvent.type)) {
    return { directory: text(outer.directory), event: wrappedEvent };
  }
  if (!text(outer.type))
    return;
  return { directory: undefined, event: outer };
}
function freezeEvent(value) {
  return Object.freeze(value);
}
function normalizeOpenCodeEvent(input) {
  const parsed = envelope(input);
  if (!parsed)
    return;
  const { directory, event } = parsed;
  const properties = record(event.properties) || {};
  if (event.type === "session.status") {
    const sessionID = text(properties.sessionID);
    const status = text(record(properties.status)?.type);
    if (!sessionID || !status)
      return;
    return freezeEvent({ kind: "session", action: "status", sessionID, directory, status });
  }
  if (event.type === "session.idle" || event.type === "session.compacted") {
    const sessionID = text(properties.sessionID);
    if (!sessionID)
      return;
    return freezeEvent({
      kind: "session",
      action: event.type === "session.idle" ? "idle" : "compacted",
      sessionID,
      directory
    });
  }
  if (event.type === "session.created" || event.type === "session.updated" || event.type === "session.deleted") {
    const info = record(properties.info);
    const sessionID = text(info?.id);
    if (!sessionID)
      return;
    return freezeEvent({
      kind: "session",
      action: event.type.slice("session.".length),
      sessionID,
      directory: directory || text(info?.directory),
      parentID: text(info?.parentID)
    });
  }
  if (event.type === "session.error") {
    const sessionID = text(properties.sessionID);
    if (!sessionID)
      return;
    return freezeEvent({ kind: "session", action: "error", sessionID, directory });
  }
  if (event.type === "message.updated") {
    const info = record(properties.info);
    const sessionID = text(info?.sessionID);
    const messageID = text(info?.id);
    const role = text(info?.role);
    if (!sessionID || !messageID || !role)
      return;
    const time = record(info?.time);
    return freezeEvent({
      kind: "message",
      action: "updated",
      sessionID,
      directory,
      messageID,
      role,
      completedAt: Number.isFinite(time?.completed) ? time.completed : undefined,
      finish: text(info?.finish)
    });
  }
  if (event.type === "command.executed") {
    const sessionID = text(properties.sessionID);
    const name = text(properties.name);
    if (!sessionID || !name)
      return;
    return freezeEvent({
      kind: "command",
      action: "executed",
      sessionID,
      directory,
      name,
      arguments: typeof properties.arguments === "string" ? properties.arguments : "",
      messageID: text(properties.messageID)
    });
  }
  if (event.type === "server.instance.disposed") {
    const disposedDirectory = directory || text(properties.directory);
    if (!disposedDirectory)
      return;
    return freezeEvent({ kind: "server", action: "disposed", directory: disposedDirectory });
  }
  return;
}

// src/source/runtime/session-registry.js
var DEFAULT_SESSION_STALE_MS = 12 * 60 * 60 * 1000;
function sessionKey(sessionID) {
  return String(sessionID || "").trim();
}
function createSessionRegistry({ now = Date.now, staleAfterMs = DEFAULT_SESSION_STALE_MS } = {}) {
  if (typeof now !== "function")
    throw new TypeError("session registry requires a clock function");
  if (!Number.isFinite(staleAfterMs) || staleAfterMs < 0)
    throw new TypeError("session registry requires a non-negative staleAfterMs");
  const sessions = new Map;
  function observeExternal(sessionID, runtime) {
    const key = sessionKey(sessionID);
    if (!key)
      throw new TypeError("session registry requires a session ID");
    const seenAt = Number(now());
    if (!Number.isFinite(seenAt))
      throw new TypeError("session registry clock must return a finite number");
    const entry = Object.freeze({ sessionID: key, runtime, seenAt });
    sessions.set(key, entry);
    return entry;
  }
  function peek(sessionID) {
    return sessions.get(sessionKey(sessionID));
  }
  function remove(sessionID, expectedRuntime) {
    const key = sessionKey(sessionID);
    const current = sessions.get(key);
    if (!current)
      return false;
    if (arguments.length > 1 && current.runtime !== expectedRuntime)
      return false;
    return sessions.delete(key);
  }
  function pruneStale(at = now()) {
    const timestamp = Number(at);
    if (!Number.isFinite(timestamp))
      throw new TypeError("session registry prune time must be finite");
    const removed = [];
    for (const [key, entry] of sessions) {
      if (timestamp - entry.seenAt < staleAfterMs)
        continue;
      sessions.delete(key);
      removed.push(key);
    }
    return removed;
  }
  function entries() {
    return [...sessions.values()];
  }
  return Object.freeze({
    observeExternal,
    peek,
    remove,
    pruneStale,
    entries
  });
}

// src/source/runtime/scope.js
function createRuntimeScope() {
  const controller = new AbortController;
  const cleanups = new Set;
  let disposed = false;
  function track(cleanup) {
    if (typeof cleanup !== "function")
      throw new TypeError("runtime scope cleanup must be a function");
    if (disposed) {
      cleanup();
      return () => false;
    }
    const entry = { cleanup };
    cleanups.add(entry);
    let tracked = true;
    return () => {
      if (!tracked)
        return false;
      tracked = false;
      return cleanups.delete(entry);
    };
  }
  function guard(callback) {
    if (typeof callback !== "function")
      throw new TypeError("runtime scope guard requires a function");
    return function(...args) {
      if (disposed)
        return;
      return callback.apply(this, args);
    };
  }
  function dispose(reason) {
    if (disposed)
      return false;
    disposed = true;
    controller.abort(reason);
    const errors = [];
    for (const entry of [...cleanups].reverse()) {
      cleanups.delete(entry);
      try {
        entry.cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length)
      throw new AggregateError(errors, "runtime scope cleanup failed");
    return true;
  }
  return Object.freeze({
    signal: controller.signal,
    isActive: () => !disposed,
    track,
    guard,
    dispose
  });
}

// src/source/runtime/timers.js
function createOwnedTimer(scope, callback, delay, repeat, api, ref) {
  if (!scope?.isActive?.())
    return;
  let active = true;
  let release;
  let handle;
  const invoke = scope.guard((...args) => {
    if (!active)
      return;
    if (!repeat) {
      active = false;
      release?.();
    }
    callback(...args);
  });
  handle = repeat ? api.setInterval(invoke, delay) : api.setTimeout(invoke, delay);
  release = scope.track(() => {
    if (repeat)
      api.clearInterval(handle);
    else
      api.clearTimeout(handle);
  });
  if (!ref)
    handle?.unref?.();
  return Object.freeze({
    handle,
    cancel() {
      if (!active)
        return false;
      active = false;
      if (repeat)
        api.clearInterval(handle);
      else
        api.clearTimeout(handle);
      release();
      return true;
    }
  });
}
function createRuntimeTimers(scope, api = globalThis) {
  return Object.freeze({
    timeout(callback, delay, options = {}) {
      return createOwnedTimer(scope, callback, delay, false, api, options.ref !== false);
    },
    interval(callback, delay, options = {}) {
      return createOwnedTimer(scope, callback, delay, true, api, options.ref !== false);
    }
  });
}

// src/source/runtime/session-manager.js
function defaultRuntimeFactory({ sessionID, timerAPI }) {
  const scope = createRuntimeScope();
  return Object.freeze({
    sessionID,
    scope,
    timers: createRuntimeTimers(scope, timerAPI),
    dispose: (reason) => scope.dispose(reason)
  });
}
function validateRuntime(runtime, sessionID) {
  if (!runtime || runtime.sessionID !== sessionID)
    throw new TypeError("session runtime factory must preserve the session ID");
  if (typeof runtime?.scope?.isActive !== "function")
    throw new TypeError("session runtime factory must provide an active scope");
  if (typeof runtime.dispose !== "function")
    throw new TypeError("session runtime factory must provide dispose()");
  return runtime;
}
function createSessionRuntimeManager({
  now = Date.now,
  staleAfterMs = DEFAULT_SESSION_STALE_MS,
  timerAPI = globalThis,
  runtimeFactory = defaultRuntimeFactory
} = {}) {
  if (typeof runtimeFactory !== "function")
    throw new TypeError("session runtime manager requires a runtime factory");
  const registry = createSessionRegistry({ now, staleAfterMs });
  let disposed = false;
  function observeExternal(sessionID) {
    if (disposed)
      throw new Error("session runtime manager is disposed");
    const key = String(sessionID || "").trim();
    if (!key)
      throw new TypeError("session runtime manager requires a session ID");
    const current = registry.peek(key);
    const runtime = current?.runtime?.scope?.isActive?.() ? current.runtime : validateRuntime(runtimeFactory({ sessionID: key, timerAPI }), key);
    registry.observeExternal(key, runtime);
    return runtime;
  }
  function peek(sessionID) {
    return registry.peek(sessionID)?.runtime;
  }
  function entries() {
    return registry.entries();
  }
  function remove(sessionID, { expectedRuntime, reason } = {}) {
    const current = registry.peek(sessionID);
    if (!current)
      return false;
    if (expectedRuntime !== undefined && current.runtime !== expectedRuntime)
      return false;
    if (!registry.remove(sessionID, current.runtime))
      return false;
    current.runtime.dispose(reason);
    return true;
  }
  function pruneStale(at = now()) {
    const before = new Map(registry.entries().map((entry) => [entry.sessionID, entry.runtime]));
    const removed = registry.pruneStale(at);
    const errors = [];
    for (const sessionID of removed) {
      try {
        before.get(sessionID)?.dispose("stale-session");
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length)
      throw new AggregateError(errors, "stale session cleanup failed");
    return removed;
  }
  function dispose(reason) {
    if (disposed)
      return false;
    disposed = true;
    const errors = [];
    for (const entry of registry.entries()) {
      registry.remove(entry.sessionID, entry.runtime);
      try {
        entry.runtime.dispose(reason);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length)
      throw new AggregateError(errors, "session runtime manager cleanup failed");
    return true;
  }
  return Object.freeze({
    observeExternal,
    peek,
    entries,
    remove,
    pruneStale,
    dispose
  });
}

// src/source/opencode2/events.js
function record2(value) {
  return value && typeof value === "object" ? value : undefined;
}
function text2(value) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function directoryFrom(raw) {
  return text2(record2(raw?.location)?.directory);
}
function sessionIDFrom(raw) {
  const data = record2(raw?.data);
  return text2(data?.sessionID);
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

function normalizeOpenCode2NativeEvent(raw) {
  const type = text2(raw?.type);
  if (!type)
    return;
  const data = record2(raw?.data) || {};
  const directory = directoryFrom(raw);
  const sessionID = sessionIDFrom(raw);
  if (type === "session.inbox.enqueued") {
    const item = record2(data.item);
    const payload = record2(item?.payload);
    const parsed = item?.type === "user" ? parseOpenCode2LoopCommandText(payload?.text) : undefined;
    if (!sessionID || !parsed)
      return;
    return Object.freeze({
      kind: "command",
      action: "executed",
      sessionID,
      directory,
      name: parsed.name,
      arguments: parsed.arguments
    });
  }
  if (type === "session.status") {
    const status = text2(record2(data.status)?.type);
    if (!sessionID || !status)
      return;
    return Object.freeze({ kind: "session", action: "status", sessionID, directory, status });
  }
  if (type === "session.idle") {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "session", action: "idle", sessionID, directory });
  }
  if (type === "session.execution.started") {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "session", action: "status", sessionID, directory, status: "busy" });
  }
  if (type === "session.execution.succeeded") {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "session", action: "idle", sessionID, directory });
  }
  if (type === "session.inbox.delivered" || type === "session.inbox.cancelled") {
    if (!sessionID || !text2(data.inboxID))
      return;
    return Object.freeze({ kind: "inbox", action: type.endsWith("delivered") ? "delivered" : "cancelled", nativeInboxEvent: true, sessionID, directory, inboxID: data.inboxID });
  }
  if (["session.compaction.started", "session.compaction.ended", "session.compaction.failed"].includes(type)) {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "compaction", action: type.split(".").at(-1), sessionID, directory, reason: text2(data.reason), inputID: text2(data.inputID), error: text2(record2(data.error)?.message) });
  }
  if (["session.execution.failed", "session.execution.interrupted"].includes(type)) {
    if (!sessionID)
      return;
    const failure = type === "session.execution.failed"
    const retryDelayMs = failure ? nativeExecutionRetryDelay(data.error) : 0
    const retryBlocked = failure ? nativeExecutionRetryBlock(data.error) || (retryDelayMs === null ? "retry-delay-unverified" : undefined) : undefined
    return Object.freeze({ kind: "session", action: "error", sessionID, directory, reason: type, ...(retryBlocked ? {retryBlocked} : retryDelayMs > 0 ? {retryDelayMs} : {}) });
  }
  if (["session.shell.started", "session.shell.ended"].includes(type)) {
    if (!sessionID)
      return;
    const shell = record2(data.shell) || {};
    return Object.freeze({ kind: "shell", action: type.endsWith("started") ? "started" : "ended", sessionID, directory, shellID: shell.id, command: shell.command, code: typeof shell.exit === "number" ? shell.exit : -1, status: shell.status, metadata: shell.metadata });
  }
  if (type === "location.shutdown")
    return Object.freeze({ kind: "server", action: "disposed", directory });
  if (type === "session.created") {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "session", action: "created", sessionID, directory: directory || text2(record2(data.location)?.directory) });
  }
  if (type === "session.deleted") {
    if (!sessionID)
      return;
    return Object.freeze({ kind: "session", action: "deleted", sessionID, directory });
  }
  return;
}

// src/source/opencode2/event-bridge.js
function cleanupRegistration(registration) {
  if (typeof registration === "function")
    return registration;
  if (!registration || typeof registration !== "object")
    return;
  for (const key of ["dispose", "unsubscribe", "close"]) {
    if (typeof registration[key] === "function")
      return registration[key].bind(registration);
  }
  return;
}
function eventStream(registration) {
  const stream = registration?.stream ?? registration;
  if (!stream || typeof stream[Symbol.asyncIterator] !== "function") {
    throw new TypeError("OpenCode 2 event subscribe must return an async event stream");
  }
  return stream;
}
function sameDirectory(expected, actual) {
  if (!expected || !actual) return true;
  if (!path.isAbsolute(String(expected)) || !path.isAbsolute(String(actual))) return false;
  return path.relative(path.resolve(String(expected)),path.resolve(String(actual))) === "";
}

function createOpenCode2EventBridge({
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

// src/source/opencode2/status-rpc.js
init_state();
import path9 from "path";

// src/source/status-rpc.js
var RESERVED_ERROR_PREFIX = "rpc.";
function assertNoReservedErrors(definition) {
  for (const method of Object.values(definition.methods)) {
    for (const name of Object.keys(method?.errors ?? {})) {
      if (name.startsWith(RESERVED_ERROR_PREFIX)) {
        throw new Error(`RPC error names starting with "${RESERVED_ERROR_PREFIX}" are reserved: ${name}`);
      }
    }
  }
}
var LoopStatusRpc = Object.freeze({
  id: "bybrawe-opencode-loop-status",
  methods: Object.freeze({
    reservation: Object.freeze({
      "input": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "sessionID": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          }
        },
        "required": [
          "sessionID"
        ]
      },
      "output": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "schemaVersion": {
            "type": "integer",
            "const": 1
          },
          "sessionID": {
            "type": "string"
          },
          "directory": {
            "type": "string"
          },
          "reserved": {
            "type": "boolean"
          },
          "reason": {
            "type": "string",
            "maxLength": 100
          }
        },
        "required": [
          "schemaVersion",
          "sessionID",
          "directory",
          "reserved",
          "reason"
        ]
      }
    }),
    dashboard: Object.freeze({
      "input": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "sessionID": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          }
        },
        "required": [
          "sessionID"
        ]
      },
      "output": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "schemaVersion": {
            "type": "integer",
            "const": 2
          },
          "sessionID": {
            "type": "string",
            "maxLength": 256
          },
          "directory": {
            "type": "string"
          },
          "text": {
            "type": "string",
            "maxLength": 4096
          },
          "ready": {
            "type": "boolean"
          },
          "token": {
            "type": "string",
            "maxLength": 64
          },
          "metrics": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "label": {
                  "type": "string",
                  "maxLength": 60
                },
                "value": {
                  "type": "string",
                  "maxLength": 120
                }
              },
              "required": [
                "label",
                "value"
              ]
            },
            "maxItems": 10
          },
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "id": {
                  "type": "string",
                  "maxLength": 256
                },
                "kind": {
                  "type": "string",
                  "maxLength": 20
                },
                "title": {
                  "type": "string",
                  "maxLength": 500
                },
                "status": {
                  "type": "string",
                  "maxLength": 40
                },
                "detail": {
                  "type": "string",
                  "maxLength": 500
                },
                "meta": {
                  "type": "string",
                  "maxLength": 500
                },
                "current": {
                  "type": "integer",
                  "minimum": 0
                },
                "total": {
                  "type": "integer",
                  "minimum": 0
                },
                "actions": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 20
                  },
                  "maxItems": 6
                }
              },
              "required": [
                "id",
                "kind",
                "title",
                "status",
                "detail",
                "meta",
                "current",
                "total",
                "actions"
              ]
            },
            "maxItems": 80
          }
        },
        "required": [
          "schemaVersion",
          "sessionID",
          "directory",
          "text",
          "ready",
          "token",
          "metrics",
          "items"
        ]
      }
    }),
    read: Object.freeze({
      input: Object.freeze({
        type: "object",
        additionalProperties: false,
        properties: Object.freeze({ sessionID: Object.freeze({ type: "string", minLength: 1, maxLength: 256 }) }),
        required: Object.freeze(["sessionID"])
      }),
      output: Object.freeze({
        type: "object",
        additionalProperties: false,
        properties: Object.freeze({
          schemaVersion: Object.freeze({ type: "integer", const: 1 }),
          sessionID: Object.freeze({ type: "string" }),
          directory: Object.freeze({ type: "string" }),
          text: Object.freeze({ type: "string", maxLength: 4096 })
        }),
        required: Object.freeze(["schemaVersion", "sessionID", "directory", "text"])
      })
    })
  }),
  events: Object.freeze({"report":{"schema":{"type":"object","additionalProperties":false,"properties":{"sessionID":{"type":"string","minLength":1,"maxLength":256},"text":{"type":"string","maxLength":16384},"reportedAt":{"type":"integer","minimum":0}},"required":["sessionID","text","reportedAt"]}}})
});
assertNoReservedErrors(LoopStatusRpc);

// src/source/tui/format.js
init_jobs();

// src/source/runtime/schedule-policy.js
init_jobs();
var TERMINAL_GOAL_STATUSES = new Set(["completed", "blocked", "cleared"]);
function inferredScheduleMode(job) {
  const explicit = String(job?.scheduleMode || "").toLowerCase();
  if (["idle", "interval", "once", "watch"].includes(explicit))
    return explicit;
  if (job?.watchPaths?.length)
    return "watch";
  if (Number(job?.maxRuns || 0) === 1 && job?.immediate === false && Number(job?.intervalMs || 0) > 0)
    return "once";
  return Number(job?.intervalMs || 0) === 0 ? "idle" : "interval";
}
function jobRunnable(job) {
  if (!job)
    return false;
  if (isGoalJob(job) && TERMINAL_GOAL_STATUSES.has(job.goalStatus))
    return false;
  if (!job.enabled || job.paused)
    return false;
  if (Number(job.maxRuns || 0) > 0 && Number(job.runCount || 0) >= Number(job.maxRuns || 0))
    return false;
  return true;
}
function jobDueAt(job, current = Date.now()) {
  if (!jobRunnable(job))
    return Infinity;
  if (Number(job.runNowRequestedAt || 0) > 0)
    return current;
  const created = Date.parse(job.createdAt || "");
  if (Number(job.maxRuntimeMs || 0) > 0 && Number.isFinite(created) && current - created >= Number(job.maxRuntimeMs || 0))
    return current;
  if (job.resumeOnFailure === true && Number.isFinite(job.retryNotBefore) && job.retryNotBefore > 0) return job.retryNotBefore;
  if (job.watchPaths?.length)
    return job.watchTriggered === true ? current : Infinity;
  const intervalMs = Number(job.intervalMs || 0);
  if (intervalMs === 0)
    return current;
  const lastRunAt = Number(job.lastRunAt || 0);
  if (!lastRunAt) {
    if (job.immediate === false)
      return (Number.isFinite(created) ? created : current) + intervalMs;
    return current;
  }
  return lastRunAt + intervalMs;
}
function scheduleDescription(job) {
  const mode = inferredScheduleMode(job);
  const intervalMs = Number(job?.intervalMs || 0);
  if (mode === "idle")
    return "every idle";
  if (mode === "watch")
    return `on watch: ${(job.watchPaths || []).join(", ")}`;
  if (mode === "once")
    return intervalMs > 0 ? `once after ${durationToText(intervalMs)}` : "once on next idle";
  if (job?.immediate === false)
    return `every ${durationToText(intervalMs)}, first after ${durationToText(intervalMs)}`;
  return `every ${durationToText(intervalMs)}, starts on next idle`;
}

// src/source/tui/format.js
var MAX_JOBS = 6;
var MAX_NAME = 18;
var OVERDUE_AFTER_MS = 30000;
function truncate(value, max) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}\u2026`;
}
function count(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0;
}
function compactNumber(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n < 1000)
    return String(Math.round(n));
  if (n < 1e6)
    return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}K`;
  if (n < 1e9)
    return `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)}M`;
  return `${(n / 1e9).toFixed(2)}B`;
}
function jobName(job) {
  return truncate(job?.name || job?.id || "job", MAX_NAME);
}
function failureReason(job) {
  return truncate(job?.pauseReason || job?.lastFailureReason || "", 160);
}
function humanDuration(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0));
  if (value < 1000)
    return `${value}ms`;
  const seconds = Math.floor(value / 1000);
  if (seconds < 60)
    return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48)
    return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
function sidebarJobState(job, availability) {
  if (job?.v2Run) return job.stopRequested ? "stopping" : "reserved"
  // Check permanent scheduling exclusions before pause, including terminal goal jobs.
  if (!jobRunnable(job?.paused ? { ...job, paused: false } : job)) return "stopped"
  if (job?.paused) return "paused"
  if (!availability.streamAvailable) return "waiting-stream"
  if (availability.reserved) return "waiting-reservation"
  return "runnable"
}

function describeScheduleState(job, current, availability) {
  const state = sidebarJobState(job,availability)
  if (state === "stopping") return "stopping; awaiting verified terminal"
  if (state === "reserved") {
    const phase = ["reserved","preparing","admitting"].includes(job.v2Run.phase) ? job.v2Run.phase : "unknown";
    const detail = job.v2Run.status === "admitted" ? "admitted" : phase;
    return "persisted reservation (" + detail + ")" + (job.v2Run.delivered === true ? "; delivery recorded" : "");
  }
  if (state === "waiting-stream") return "scheduler unavailable"
  if (state === "waiting-reservation") return "waiting for session reservation"
  if (state === "stopped") return "stopped"
  if (state === "paused") return "paused"
  if (Number(job?.runNowRequestedAt || 0) > 0)
    return "due now; waiting for idle";
  const mode = inferredScheduleMode(job);
  const runnable = jobRunnable(job);
  if (!runnable)
    return "not runnable";
  const dueAt = jobDueAt(job, current);
  if (!Number.isFinite(dueAt))
    return mode === "watch" ? "waiting for watched change" : "not scheduled";
  if (dueAt <= current)
    return mode === "idle" ? "waiting for idle" : "due; waiting for idle";
  return `due in ${humanDuration(dueAt - current)}`;
}
function describeLastFinalization(job) {
  if (typeof job?.lastFinalization !== "string") return ""
  const value = truncate(job.lastFinalization.replace(/[\u0000-\u001f\u007f-\u009f]/g, " "), 60)
  return value ? "last result: " + value : ""
}

function describeJob(job, current, availability) {
  const parts = [];
  parts.push(truncate(scheduleDescription(job), 90));
  const runnable = sidebarJobState(job,availability) === "runnable";
  const dueAt = jobDueAt(job, current);
  const overdueMs = runnable && Number.isFinite(dueAt) ? current - dueAt : Number.POSITIVE_INFINITY;
  if (Number.isFinite(overdueMs) && overdueMs >= OVERDUE_AFTER_MS) {
    parts.push(`! overdue ${humanDuration(overdueMs)}`);
  }
  parts.push(describeScheduleState(job, current, availability));
  parts.push(`runs ${compactNumber(count(job?.runCount))}`);
  parts.push(`fail ${compactNumber(count(job?.failureCount))}`);
  const result = describeLastFinalization(job);
  if (result) parts.push(result);
  if (job?.safe)
    parts.push("safe");
  if (job?.askNever)
    parts.push("ask-never");
  if (job?.noOverlap)
    parts.push("no-overlap");
  return parts.join(" \xB7 ");
}
function formatLoopSidebar(state, current = Date.now(), options = {}) {
  const jobs = Array.isArray(state?.jobs) ? state.jobs.filter((job) => job && typeof job === "object") : [];
  if (!jobs.length)
    return "OpenCode Loop\nNo loop jobs" + (options.liveReserved ? "\nSession reservation active" : "") + (options.streamAvailable === false ? "\nScheduler unavailable" : "");
  const availability = {
    reserved: Boolean(options.liveReserved || jobs.some(job=>job.v2Run)),
    streamAvailable: options.streamAvailable !== false,
  }
  const states = jobs.map(job=>sidebarJobState(job,availability))
  const countState = (...wanted) => states.filter(state=>wanted.includes(state)).length
  const summary = [`${jobs.length} job${jobs.length === 1 ? "" : "s"} · ${countState("runnable")} runnable`]
  const reserved = countState("reserved","stopping")
  const waiting = countState("waiting-stream","waiting-reservation")
  const paused = countState("paused")
  const stopped = countState("stopped")
  if (reserved) summary.push(`${reserved} reserved`)
  else if (availability.reserved) summary.push("session reserved")
  if (waiting) summary.push(`${waiting} waiting`)
  if (paused) summary.push(`${paused} paused`)
  if (stopped) summary.push(`${stopped} stopped`)
  if (!availability.streamAvailable) summary.push("scheduler unavailable")

  const lines = ["OpenCode Loop", summary.join(" \xB7 ")];
  for (const job of jobs.slice(0, MAX_JOBS)) {
    const mark = isGoalJob(job) ? `goal:${truncate(goalStatusText(job) || "unknown", 20)}` : jobKindLabel(job);
    lines.push(`${jobName(job)} \xB7 ${mark} \xB7 ${describeJob(job, current, availability)}`);
  }
  if (jobs.length > MAX_JOBS)
    lines.push(`\u2026 +${jobs.length - MAX_JOBS} more`);
  const failures = jobs.map((job) => [jobName(job), failureReason(job)]).filter(([, reason]) => reason);
  for (const [name, reason] of failures.slice(0, 3))
    lines.push(`! ${reason} (${truncate(name, MAX_NAME)})`);
  if (failures.length > 3)
    lines.push(`\u2026 +${failures.length - 3} more stop reason(s)`);
  return lines.join(`
`);
}
function jobKindLabel(job) {
  return truncate(String(job?.kind || "prompt").toLowerCase(), 12);
}

// src/source/opencode2/status-rpc.js
var unavailable2 = () => new Error("Loop status is unavailable for this session location.");
var record3 = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined;
var CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
import { createHash as dashboardHash } from "node:crypto";
function createHashForDashboard(value) { return dashboardHash("sha256").update(value).digest("hex"); }
function scheduleState(job, current = Date.now()) {
  if (!job?.enabled) return "stopped"
  if (job?.paused) return "paused"
  if (Number(job?.runNowRequestedAt || 0) > 0) return "due now; waiting for idle"
  const mode = inferredScheduleMode(job)
  const dueAt = jobDueAt(job, current)
  if (!Number.isFinite(dueAt)) return mode === "watch" ? "waiting for watched change" : "not scheduled"
  if (dueAt <= current) return mode === "idle" ? "waiting for idle" : "due; waiting for idle"
  return `due in ${durationToText(dueAt - current)}`
}
function validatedLoopJobs(state) {
  if (!Array.isArray(state?.jobs)) throw unavailable();
  const ids = new Set();
  for (const job of state.jobs) {
    if (!job || typeof job !== "object" || Array.isArray(job) || typeof job.id !== "string" || !job.id.trim() || ids.has(job.id)) throw unavailable();
    ids.add(job.id);
    if (job.v2Run != null && (typeof job.v2Run !== "object" || Array.isArray(job.v2Run) || typeof job.v2Run.id !== "string" || !job.v2Run.id)) throw unavailable();
  }
  return state.jobs;
}
function loopSnapshot(state,now,streamAvailable,liveReserved) {
  const clean=(v,n=500)=>String(v??"").replace(/[\u0000-\u001f\u007f-\u009f]/g," ").trim().slice(0,n);
  const n=v=>Math.max(0,Math.min(Number.MAX_SAFE_INTEGER,Math.floor(Number(v)||0)));
  const jobs=validatedLoopJobs(state);
  const counts=new Map();
  for(const j of jobs)counts.set(j.id,(counts.get(j.id)||0)+1);
  const reserved=Boolean(liveReserved||jobs.some(j=>j.v2Run));
  const availability={reserved,streamAvailable};
  const states=jobs.map(job=>sidebarJobState(job,availability));
  const countState=(...wanted)=>states.filter(state=>wanted.includes(state)).length;
  const metrics=[{label:"Jobs",value:String(jobs.length)},{label:"Runnable",value:String(countState("runnable"))},{label:"Paused",value:String(countState("paused"))},{label:"Reservations",value:String(countState("reserved","stopping"))},{label:"Waiting",value:String(countState("waiting-stream","waiting-reservation"))},{label:"Stopped",value:String(countState("stopped"))},{label:"Runs",value:String(jobs.reduce((a,j)=>a+n(j.runCount),0))},{label:"Failures",value:String(jobs.reduce((a,j)=>a+n(j.failureCount),0))}];
  metrics.push({label:"Scheduler",value:streamAvailable?"Connected":"Unavailable"});
  if(jobs.length>80)metrics.push({label:"More jobs",value:String(jobs.length-80)});
  const items=jobs.slice(0,80).map(j=>{
    const id=clean(j.id,256), valid=/^[A-Za-z0-9_.-]{1,80}$/.test(id)&&id===j.id&&counts.get(j.id)===1;
    const state=sidebarJobState(j,availability);
    const status=state==="reserved"?"in-flight":state;
    const actions=valid?(j.stopRequested&&j.v2Run?[]:["stop"]):[];
    if(valid&&!j.v2Run&&state!=="stopped"){
      if(j.paused){if(streamAvailable)actions.unshift("resume");}else if(jobRunnable(j)){actions.unshift("pause");if(!reserved&&streamAvailable)actions.unshift("now");}
    }else if(valid&&j.v2Run&&!j.paused&&!j.stopRequested)actions.unshift("pause");
    const kind=clean(j.kind||"prompt",20);
    return {id,kind:"job",title:clean(j.name||id),status,detail:clean(j.pauseReason||j.lastFailureReason||(kind==="prompt"?j.action:"")||""),meta:clean([kind,describeScheduleState(j,now,availability),"runs "+n(j.runCount),"failures "+n(j.failureCount),describeLastFinalization(j),scheduleDescription(j)].filter(Boolean).join(" · ")),current:n(j.runCount),total:n(j.maxRuns),actions};
  });
  // Include all persisted controls (including watch/limits) and live scheduler
  // availability, but not the wall-clock countdown.
  const token=createHashForDashboard(JSON.stringify([streamAvailable,Boolean(liveReserved),jobs]));
  return {ready:true,token,metrics,items};
}
async function registerLoopStatusRpc(ctx, liveAdmission = () => false, streamAvailable = () => true) {
  if (typeof ctx?.rpc?.register !== "function")
    return async () => {};
  const directory = ctx?.location?.directory;
  if (!directory || !path9.isAbsolute(directory) || typeof ctx?.session?.get !== "function")
    throw unavailable2();
  let closed = false;
  const lifetime = new AbortController();
  let disposal;
  const resolve = async (input, context) => {
      const request = record3(input);
      const sessionID = request?.sessionID;
      if (!request || Object.keys(request).some((key) => key !== "sessionID") || typeof sessionID !== "string" || !sessionID || sessionID.length > 256) {
        throw unavailable2();
      }
      if (closed || context?.signal?.aborted)
        throw unavailable2();
      let session;
      try {
        session = record3(await readNativeSessionWithin(input=>ctx.session.get(input),sessionID,[context?.signal,lifetime.signal]));
      } catch { throw unavailable2(); }
      if (closed || context?.signal?.aborted || session?.id !== sessionID)
        throw unavailable2();
      const location = record3(session?.location);
      const actual = location?.directory;
      if (typeof actual !== "string" || !path9.isAbsolute(actual) || path9.relative(path9.resolve(directory), path9.resolve(actual)) !== "") {
        throw unavailable2();
      }
      if ((location?.workspaceID ?? "") !== (ctx?.location?.workspaceID ?? ""))
        throw unavailable2();
      return { sessionID, actual };
  };
  const registration = await ctx.rpc.register(LoopStatusRpc, {
    read: async (input, context) => {
      const {sessionID,actual}=await resolve(input,context);
      let text;
      try {
        const before=Boolean(liveAdmission(sessionID));
        const state = await peekState(actual, sessionID);
        if (closed || context?.signal?.aborted)
          throw unavailable2();
        text = formatLoopSidebar(state, Date.now(), {liveReserved:before||Boolean(liveAdmission(sessionID)),streamAvailable:Boolean(streamAvailable())});
      } catch (error) {
        if (error?.message === unavailable2().message)
          throw error;
        text = `OpenCode Loop
! Loop storage unavailable`;
      }
      text = text.replace(CONTROL_CHARS, "").slice(0, 4096);
      return { schemaVersion: 1, sessionID, directory: actual, text };
    },
    reservation: async (input, context) => {
      const {sessionID,actual}=await resolve(input,context);
      let reserved=true, reason="state-unavailable";
      try {
        // Read live admission both before and after the durable read. A stop
        // command must not hide work still owned by the running runtime.
        const before=liveAdmission(sessionID);
        const state=await peekState(actual,sessionID);
        const live=before||liveAdmission(sessionID);
        reserved=Boolean(live||validatedLoopJobs(state).some(job=>job.v2Run));
        reason=live?"live-loop-admission":reserved?"persisted-loop-admission":"none";
      } catch {}
      if(closed||context?.signal?.aborted)throw unavailable2();
      return {schemaVersion:1,sessionID,directory:actual,reserved,reason};
    },
    dashboard: async (input, context) => {
      const {sessionID,actual}=await resolve(input,context);
      let snapshot, text;
      try {
        const before=Boolean(liveAdmission(sessionID));
        const state=await peekState(actual,sessionID);
        const now=Date.now();
        const liveReserved=before||Boolean(liveAdmission(sessionID));
        const connected=Boolean(streamAvailable());
        snapshot=loopSnapshot(state,now,connected,liveReserved);
        text=formatLoopSidebar(state,now,{liveReserved,streamAvailable:connected});
      }catch{snapshot={ready:false,token:"",metrics:[],items:[]};text="Loop storage unavailable";}
      if(closed||context?.signal?.aborted)throw unavailable2();
      return {schemaVersion:2,sessionID,directory:actual,text:text.replace(CONTROL_CHARS,"").slice(0,4096),...snapshot};
    }
  });
  const disposeStatus = () => {
    if (disposal) return disposal;
    closed = true;
    lifetime.abort();
    disposal = Promise.resolve().then(async () => { await registration.dispose(); });
    return disposal;
  };
  disposeStatus.report = async ({sessionID,text}) => {
    if(closed || typeof registration.events?.emit !== "function") throw unavailable2();
    await resolve({sessionID},{});
    if(closed || lifetime.signal.aborted) throw unavailable2();
    const safe=String(text).replace(CONTROL_CHARS,"");
    const bounded=safe.length>16384?safe.slice(0,16350)+"\n[Report truncated]":safe;
    await registration.events.emit("report",{sessionID,text:bounded,reportedAt:Date.now()});
  };
  return disposeStatus;
}

// src/source/opencode2/native-plugin.js
init_process();
init_state();

// src/source/core/progress.js
import { promises as fs5 } from "fs";
import path10 from "path";
var DEFAULT_PROGRESS_MD = `# Progress

## Current Goal
Describe the current project goal here.

## Agent Rules
- Do not ask questions unless truly blocked.
- Make reasonable assumptions and continue.
- Work on unfinished TODOs in order.
- Mark completed TODOs with [x].
- Add new bugs, ideas, and follow-up work as TODOs.
- Run tests, lint, or build when available.
- Do not run destructive commands, force pushes, production deploys, or database resets.

## Active TODO
- [ ] Review the project structure and pick the next safe improvement.

## Completed
- [x] Created progress.md.

## Backlog Ideas
- [ ] Add more project-specific tasks here.

## Blocked
- None.
`;
function inside(root, candidate) {
  const relative = path10.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path10.sep}`) && !path10.isAbsolute(relative);
}
async function initializeProgressFile(directory, argumentsText = "") {
  const root = await fs5.realpath(directory);
  const target = String(argumentsText || "").trim() || "progress.md";
  const file = path10.resolve(root, target);
  const relative = path10.relative(root, file);
  if (!relative || !inside(root, file))
    throw new Error("Progress file must be inside the project");
  if ([".git", ".opencode"].includes(relative.split(path10.sep)[0].toLowerCase())) {
    throw new Error("Progress file cannot replace a control-plane path");
  }
  const parent = await fs5.realpath(path10.dirname(file));
  if (!inside(root, parent))
    throw new Error("Progress file must remain inside the project; symlink escape refused");
  const resolvedFile = path10.join(parent, path10.basename(file));
  const resolvedRelative = path10.relative(root, resolvedFile);
  if ([".git", ".opencode"].includes(resolvedRelative.split(path10.sep)[0].toLowerCase())) {
    throw new Error("Progress file cannot replace a control-plane path");
  }
  try {
    await fs5.writeFile(resolvedFile, DEFAULT_PROGRESS_MD, { encoding: "utf8", flag: "wx" });
    return { created: true, file: relative };
  } catch (error) {
    if (error?.code === "EEXIST")
      return { created: false, file: relative };
    throw error;
  }
}

// src/source/opencode2/native-plugin.js
var HELP = `OpenCode Loop: native OpenCode 2 runtime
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
An uncertain admission after a restart is paused for review instead of being replayed automatically.`;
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
  if (typeof value === "function")
    await value();
  else if (typeof value?.dispose === "function")
    await value.dispose();
  else if (typeof value?.unsubscribe === "function")
    await value.unsubscribe();
}
var OpenCodeLoopNativePlugin = Object.freeze({
  id: "@bybrawe/opencode-loop",
  async setup(ctx) {
    for (const [label, fn] of [["session.get", ctx?.session?.get], ["session.prompt", ctx?.session?.prompt], ["session.hook", ctx?.session?.hook], ["event.subscribe", ctx?.event?.subscribe], ["command.transform", ctx?.command?.transform]]) {
      if (typeof fn !== "function")
        throw new Error(`Native OpenCode Loop requires ${label}; use OpenCode 2.0.18 or newer.`);
    }
    const directory = String(ctx.location?.directory || "").trim();
    if (!directory)
      throw new Error("Native OpenCode Loop requires a project directory");
    const lifecycleAbort = new AbortController();
    // Losing the event stream revokes scheduling, not access to local controls.
    // A separate lifetime abort cancels location checks only during disposal.
    const locationAbort = new AbortController();
    const ownsSession = createNativeSessionLocationGuard({
      directory,
      workspaceID: ctx.location?.workspaceID,
      getSession: (input) => ctx.session.get(input),
      signals: [locationAbort.signal],
    });
    const registrations = [];
    let runtime;
    let statusRpcState = "unsupported";
    const reportFilterHooks = [];
    let stopStatusRpc = async () => {};
    try {
      stopStatusRpc = await registerLoopStatusRpc(ctx, sessionID => runtime ? runtime.hasAdmission(sessionID) : true, () => runtime?.eventStreamAvailable() === true);
      statusRpcState = typeof ctx.rpc?.register === "function" ? "registered" : "unsupported";
    } catch (error) {
      statusRpcState = "unavailable";
      await appendLoopLog(directory, "v2-status-rpc-unavailable", {
        message: String(error?.message || error)
      }).catch(() => {});
    }
    registrations.push(() => stopStatusRpc());
    if (statusRpcState === "registered") {
      await appendLoopLog(directory, "v2-status-rpc-ready", { host: ctx.app?.version || "unknown" }).catch(() => {});
    }
    const prompt = (request) => ctx.session.prompt({ ...request, delivery: request.delivery || "queue", metadata: { ...request.metadata, opencode_loop_v2: true } });
    const localReport = request => {
      if (typeof stopStatusRpc.report !== "function") throw new Error("Loop local reports unavailable. Reload a matching plugin; no model message was sent.");
      return stopStatusRpc.report(request);
    };
    const shellHost = createNativeShellHost({
      directory,
      onTerminal: (event) => runtime.onEvent(event),
      onError: (error) => {
        appendLoopLog(directory, "v2-shell-error", { message: String(error?.message || error) }).catch(() => {});
      }
    });
    runtime = createNativeLoopRuntime({
      directory,
      scopeAllowed: (scope) => ownsSession(scope.sessionID),
      nativeGoalReservesSession: (sessionID) => nativeOpenCodeGoalReservesSession(ctx, sessionID),
      dedicatedGoalInstalled: () => byBraweGoalPluginInstalled(ctx),
      prompt,
      report: localReport,
      command: typeof ctx.session.command === "function" ? (request) => ctx.session.command({ sessionID: request.sessionID, name: request.command, text: request.arguments || "", delivery: request.delivery || "queue" }) : undefined,
      wait: typeof ctx.session.wait === "function" ? (request) => ctx.session.wait(request) : undefined,
      compact: typeof ctx.session.compact === "function" ? (request) => ctx.session.compact(request) : undefined,
      shell: (request) => shellHost.dispatch(request),
      cancel: undefined,
      onError: (error) => {
        appendLoopLog(directory, "v2-native-error", { message: String(error?.message || error) }).catch(() => {});
      }
    });
    const bridge = createOpenCode2EventBridge({ directory, workspaceID:ctx.location?.workspaceID, allowInboxCommands: false, onStreamLost: () => {
      runtime.suspendEventStream();
      lifecycleAbort.abort();
      void appendLoopLog(directory, "v2-native-event-stream-lost", { message: "New Loop work blocked until plugin reload; unresolved admissions retained." }).catch(() => {});
    }, onEvent: async (event) => {
      if (event.sessionID && !(event.kind === "session" && event.action === "deleted") && !await ownsSession(event.sessionID)) {
        runtime.suspendSession(event.sessionID);
        return false;
      }
      return runtime.onEvent(event);
    }, onError: (error) => {
      appendLoopLog(directory, "v2-native-event-error", { message: String(error?.message || error) }).catch(() => {});
    } });
    let closed = false;
    let disposeTask;
    function dispose() {
      if (disposeTask)
        return disposeTask;
      closed = true;
      disposeTask = Promise.resolve().then(async () => {
        const errors = [];
        const stopped = bridge.dispose("native-plugin-disposed").catch((error) => {
          errors.push(error);
        });
        lifecycleAbort.abort();
        locationAbort.abort();
        // Stop native scheduling and terminate owned shell children together.
        // Waiting on the runtime first can strand a shell-dependent task.
        const shutdown = await Promise.allSettled([runtime.dispose(), shellHost.dispose(), stopped]);
        for (const item of shutdown) if (item.status === "rejected") errors.push(item.reason);
        for (const registration of [...registrations].reverse()) {
          try {
            await cleanup(registration);
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length)
          throw new AggregateError(errors, "Native Loop cleanup failed");
      });
      return disposeTask;
    }
    async function execute({ name, sessionID, arguments: argumentsText }) {
      if (closed)
        throw new Error("Native Loop is disposed");
      if (!await ownsSession(sessionID))
        throw new Error("Native Loop cannot resolve this session in the plugin location; use its own project/worktree.");
      if (closed)
        throw new Error("Native Loop is disposed");
      // SDK CommandDefinition.execute returns void. A server-only caller cannot
      // render a local status dialog; never turn this read into a user prompt.
      if (name === "loop-status") throw new Error("Loop status is a local view. Use the TUI Loop status command/sidebar or Desktop /loop-panel; this server command does not enqueue a message.");
      if (name === "loop-init") {
        const output = await initializeProgressFile(directory, argumentsText);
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
        const text = name === "loop-logs" ? await readLoopLogTail(path11.join(stateDir(directory),"loop.log"),60) : name === "loop-doctor" ? `Native OpenCode Loop
Host: ${ctx.app?.version || "unknown"}
Directory: ${directory}
Prompt hooks: enabled
Compaction ownership: native host
Delivery: durable queue
Scheduled timers: ${runtime.scheduledCount()}
Event stream: ${runtime.eventStreamAvailable() ? "connected" : "unavailable; reload OpenCode"}
Sidebar RPC: ${statusRpcState}
Report request hooks: ${reportFilterHooks.join(", ") || "unsupported"} (metadata-dependent)
Use /loop-status for paused/admitted job state.` : HELP;
        if (closed || !await ownsSession(sessionID)) throw new Error("Loop report session location changed.");
        await sendNativeLoopReport(localReport,{sessionID,text},()=>!closed);
        return { handled: true, accepted: true };
      }
      const event = { kind: "command", action: "executed", directory, sessionID, name, arguments: argumentsText };
      const result = await runtime.onEvent(event);
      if (result?.accepted === false)
        throw new Error(result.error || result.blockers?.join(" ") || "Loop command rejected");
      const shouldWake = result?.releasedReservation || (result?.job ? result.job.immediate !== false : ["loop-now", "loop-resume"].includes(name));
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
        registerOpenCode2LoopCommands(draft, { execute });
        if (typeof draft.add !== "function")
          return;
        for (const name of [...OPENCODE_LOOP_V2_PRESET_NAMES, "loop-init"]) {
          draft.add({
            name,
            description: name === "loop-init" ? "Create a missing project-local progress file." : `Native Loop ${name.slice(5)} preset`,
            execute: (input) => execute({ name, sessionID: input.sessionID, arguments: commandArguments(input) })
          });
        }
      }));
      await bridge.attach(() => ctx.event.subscribe({ signal: lifecycleAbort.signal }));
      await appendLoopLog(directory, "v2-native-ready", { host: ctx.app?.version || "unknown" });
      return dispose;
    } catch (error) {
      await dispose().catch(() => {});
      throw error;
    }
  }
});

// src/source/opencode2/capabilities.js
function hasFunction(value, key) {
  return Boolean(value && typeof value[key] === "function");
}
function frozenRecord(value) {
  return Object.freeze(value);
}
var OPENCODE_LOOP_V2_HOST_REQUIREMENTS = Object.freeze([
  "event.subscribe",
  "session.prompt"
]);
var OPENCODE_LOOP_V2_RUNTIME_REQUIREMENTS = Object.freeze([
  ...OPENCODE_LOOP_V2_HOST_REQUIREMENTS,
  "runtime.adapter"
]);
function inspectOpenCode2Context(ctx) {
  const command = ctx?.command;
  const session = ctx?.session;
  const event = ctx?.event;
  const tool = ctx?.tool;
  return frozenRecord({
    commandTransform: hasFunction(command, "transform"),
    eventSubscribe: hasFunction(event, "subscribe"),
    sessionHook: hasFunction(session, "hook"),
    sessionPrompt: hasFunction(session, "prompt"),
    sessionCommand: hasFunction(session, "command"),
    sessionShell: hasFunction(session, "shell"),
    toolTransform: hasFunction(tool, "transform"),
    toolHook: hasFunction(tool, "hook")
  });
}

// src/source/opencode2/diagnostics.js
init_state();
import { promises as fs6 } from "fs";
import path12 from "path";
var OPENCODE_LOOP_V2_HELP_TEXT = [
  "OpenCode Loop V2 experimental help:",
  "/loop 0s --max-runs 2 <prompt>                  autonomous prompt loop",
  "/loop 5m --no-now --name later --multi <prompt> delayed named prompt loop",
  "/loop 0s --command /review                       slash-command loop when the host exposes session.command",
  "/loop-status                                      show current Loop jobs",
  "/loop-now [target]                                run matching jobs on the next idle boundary",
  "/loop-pause [target] | /loop-resume [target]      pause or resume jobs",
  "/loop-stop [target] | /loop-remove [target]       remove matching jobs",
  "/loop-clear                                       clear all jobs",
  "/loop-export                                      export current session Loop state as JSON",
  "/loop-logs                                        show the latest V2 runtime events",
  "/loop-help                                        show this experimental V2 help",
  "/loop-doctor                                      show local V2 diagnostics",
  "Experimental V2 does not yet claim full stable-plugin parity; unsupported options fail closed."
].join(`
`);
function scopeFrom(event) {
  const directory = typeof event?.directory === "string" ? event.directory.trim() : "";
  const sessionID = String(event?.sessionID || "").trim();
  if (!directory || !sessionID)
    return;
  return { directory, sessionID };
}
function createOpenCode2DiagnosticsRuntime(options = {}) {
  if (typeof options.prompt !== "function")
    throw new TypeError("V2 diagnostics runtime requires prompt()");
  const readState2 = typeof options.readState === "function" ? options.readState : readState;
  const readFile = typeof options.readFile === "function" ? options.readFile : (...args) => fs6.readFile(...args);
  const runtimeVersion = options.runtimeVersion || process.version;
  const runtimePlatform = options.runtimePlatform || process.platform;
  async function exportState(event) {
    const scope = scopeFrom(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    const state = await readState2(scope.directory, scope.sessionID);
    const text = `OpenCode loop state export:
\`\`\`json
${JSON.stringify(state, null, 2)}
\`\`\``;
    const request = { sessionID: scope.sessionID, text, noReply: true };
    await options.prompt(request);
    return { handled: true, accepted: true, state, request };
  }
  async function help(event) {
    const scope = scopeFrom(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    const request = { sessionID: scope.sessionID, text: OPENCODE_LOOP_V2_HELP_TEXT, noReply: true };
    await options.prompt(request);
    return { handled: true, accepted: true, request };
  }
  async function doctor(event) {
    const scope = scopeFrom(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    const state = await readState2(scope.directory, scope.sessionID);
    const text = [
      "OpenCode Loop V2 doctor:",
      "- plugin: bybrawe.opencode-loop.v2.experimental",
      `- project directory: ${scope.directory}`,
      `- state directory: ${stateDir(scope.directory)}`,
      `- active jobs: ${(state.jobs || []).length}`,
      `- node: ${runtimeVersion}`,
      `- platform: ${runtimePlatform}`,
      "- full stable parity: not claimed",
      "- smoke test: /loop 0s --max-runs 1 continue the current task"
    ].join(`
`);
    const request = { sessionID: scope.sessionID, text, noReply: true };
    await options.prompt(request);
    return { handled: true, accepted: true, state, request };
  }
  async function logs(event) {
    const scope = scopeFrom(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    let text = "No OpenCode 2 Loop log found.";
    try {
      if(typeof options.readFile!=="function") text=await readLoopLogTail(path12.join(stateDir(scope.directory),"loop.log"),80,line=>line.includes('"v2":true'));
      else {
      const raw = await readFile(path12.join(stateDir(scope.directory), "loop.log"), "utf8");
      const lines = String(raw || "").trim().split(/\r?\n/).filter((line) => line.includes('"v2":true')).slice(-80);
      if (lines.length)
        text = lines.join(`
`);
      }
    } catch {}
    const request = { sessionID: scope.sessionID, text: `OpenCode Loop V2 logs:
${text}`, noReply: true };
    await options.prompt(request);
    return { handled: true, accepted: true, request };
  }
  async function onEvent(event) {
    if (event?.kind === "command" && event?.action === "executed") {
      if (event?.name === "loop-export")
        return await exportState(event);
      if (event?.name === "loop-help")
        return await help(event);
      if (event?.name === "loop-doctor")
        return await doctor(event);
      if (event?.name === "loop-logs")
        return await logs(event);
    }
    return { handled: false };
  }
  return Object.freeze({ onEvent, exportState, help, doctor, logs });
}

// src/source/opencode2/logging.js
init_process();
function scopeFrom2(event) {
  const directory = typeof event?.directory === "string" ? event.directory.trim() : "";
  const sessionID = String(event?.sessionID || "").trim();
  if (!directory || !sessionID)
    return;
  return { directory, sessionID };
}
function jobName2(job) {
  return String(job?.name || job?.id || "default");
}
function createOpenCode2LogRuntime(options = {}) {
  const appendLoopLog2 = typeof options.appendLoopLog === "function" ? options.appendLoopLog : appendLoopLog;
  async function append(scope, line, extra = {}) {
    try {
      await appendLoopLog2(scope.directory, line, { sessionID: scope.sessionID, v2: true, ...extra });
      return true;
    } catch {
      return false;
    }
  }
  async function record(event, result) {
    if (!result?.handled)
      return false;
    const scope = scopeFrom2(event);
    if (!scope)
      return false;
    if (event?.kind === "session" && event?.action === "idle" && result.dispatched && result.job) {
      return await append(scope, "run", {
        job: jobName2(result.job),
        kind: result.kind || "prompt",
        runs: Number(result.job.runCount || 0)
      });
    }
    if (event?.kind !== "command" || event?.action !== "executed" || result.accepted !== true)
      return false;
    if (event.name === "loop" && result.job) {
      return await append(scope, "add", { job: jobName2(result.job) });
    }
    if (event.name === "loop-now") {
      return await append(scope, "run-now", { target: result.target, count: Number(result.count || 0) });
    }
    if (event.name === "loop-pause") {
      return await append(scope, "pause", { target: result.target, count: Number(result.count || 0) });
    }
    if (event.name === "loop-resume") {
      return await append(scope, "resume", { target: result.target, count: Number(result.count || 0) });
    }
    if (event.name === "loop-stop") {
      return await append(scope, "stop", { target: result.target, count: Number(result.count || 0) });
    }
    if (event.name === "loop-remove") {
      return await append(scope, "remove", { target: result.target, count: Number(result.count || 0) });
    }
    if (event.name === "loop-clear") {
      return await append(scope, "clear", { target: result.target, count: Number(result.count || 0) });
    }
    return false;
  }
  return Object.freeze({ record });
}

// src/source/opencode2/prompt-runtime.js
init_jobs();
init_state();
var OPENCODE_LOOP_V2_PROMPT_PREFIX = "AUTONOMOUS OPENCODE LOOP ITERATION. Continue the configured task now. Do not explain the /loop command. Do not search for documentation about this plugin. Do not create scheduler files. Do not ask questions. Make reasonable assumptions and work directly.";
function directoryFrom2(event) {
  return typeof event?.directory === "string" && event.directory.trim() ? event.directory : undefined;
}
function commandParts(action) {
  const normalized = String(action || "").trim().replace(/^\/+/, "");
  return splitFirst(normalized);
}
function unsupportedRuntimeJob(job, supportsCommand) {
  const blockers = [];
  const kind = actionKind(job?.action, job);
  if (!String(job?.action || "").trim())
    blockers.push("action");
  if (kind === "command") {
    if (!supportsCommand)
      blockers.push("command-capability");
    if (!commandParts(job?.action)[0])
      blockers.push("action");
  } else if (kind !== "prompt") {
    blockers.push("kind");
  }
  if (job?.watchPaths?.length)
    blockers.push("watch");
  if (job?.promptFile)
    blockers.push("prompt-file");
  if (job?.includeFiles?.length)
    blockers.push("include-file");
  if (job?.verifyCommand)
    blockers.push("verify");
  if (job?.preflightCommand)
    blockers.push("preflight");
  if (job?.postrunCommand)
    blockers.push("postrun");
  if (job?.notifyCommand)
    blockers.push("notify");
  if (job?.branch)
    blockers.push("branch");
  if (job?.compactEveryRuns > 0 || job?.compactEveryMs > 0)
    blockers.push("compact-every");
  if (job?.gitCheckpoint || job?.checkpointOnly)
    blockers.push("checkpoint");
  if (job?.timeoutMs > 0)
    blockers.push("timeout");
  if (job?.maxRuntimeMs > 0)
    blockers.push("max-runtime");
  if (job?.maxFailures > 0)
    blockers.push("max-failures");
  if (job?.until)
    blockers.push("until");
  if (job?.stopFile)
    blockers.push("stop-file");
  return [...new Set(blockers)];
}
function jobName3(job) {
  return String(job?.name || "default");
}
function promptText(job) {
  return `${OPENCODE_LOOP_V2_PROMPT_PREFIX}

${decoratePrompt(job)}`;
}
function commandTarget(event, fallback = "all") {
  return String(event?.arguments || "").trim() || fallback;
}
function scopeFrom3(event) {
  const directory = directoryFrom2(event);
  const sessionID = String(event?.sessionID || "").trim();
  if (!directory || !sessionID)
    return;
  return { directory, sessionID, key: `${directory}\x00${sessionID}` };
}
function runNowRequested(job) {
  return Number(job?.runNowRequestedAt || 0) > 0;
}
function dueAt2(job, current) {
  if (runNowRequested(job))
    return current;
  const intervalMs = Math.max(0, Number(job?.intervalMs || 0));
  const lastRunAt = Number(job?.lastRunAt || 0);
  if (intervalMs === 0)
    return current;
  if (lastRunAt <= 0) {
    if (job?.immediate === false) {
      const createdAt = Date.parse(job?.createdAt || "");
      return (Number.isFinite(createdAt) ? createdAt : current) + intervalMs;
    }
    return current;
  }
  return lastRunAt + intervalMs;
}
function createOpenCode2PromptRuntime(options = {}) {
  if (typeof options.prompt !== "function")
    throw new TypeError("V2 prompt runtime requires prompt()");
  const supportsCommand = typeof options.command === "function";
  const now = typeof options.now === "function" ? options.now : Date.now;
  const setTimer = typeof options.setTimer === "function" ? options.setTimer : setTimeout;
  const clearTimer = typeof options.clearTimer === "function" ? options.clearTimer : clearTimeout;
  const onError = typeof options.onError === "function" ? options.onError : () => {};
  const requireBusyBeforeIdle = options.requireBusyBeforeIdle === true;
  const timers = new Map;
  const idle = new Map;
  const queues = new Map;
  const awaitingBusy = new Set;
  let disposed = false;
  function report(error) {
    try {
      onError(error);
    } catch {}
  }
  function eligibleRuntimeJob(job) {
    if (!job?.enabled || job?.paused)
      return false;
    if (unsupportedRuntimeJob(job, supportsCommand).length)
      return false;
    return !(job.maxRuns > 0 && (job.runCount || 0) >= job.maxRuns);
  }
  function clearScopeTimer(key) {
    const current = timers.get(key);
    if (!current)
      return false;
    timers.delete(key);
    try {
      clearTimer(current.handle);
    } catch {}
    return true;
  }
  function clearScope(scope) {
    clearScopeTimer(scope.key);
    idle.delete(scope.key);
    awaitingBusy.delete(scope.key);
  }
  function enqueueScope(scope, task) {
    if (disposed)
      return Promise.resolve({ handled: false, reason: "disposed" });
    const previous = queues.get(scope.key) || Promise.resolve();
    const result = previous.catch(() => {
      return;
    }).then(async () => {
      if (disposed)
        return { handled: false, reason: "disposed" };
      return await task();
    });
    const tail = result.catch(() => {
      return;
    });
    queues.set(scope.key, tail);
    tail.then(() => {
      if (queues.get(scope.key) === tail)
        queues.delete(scope.key);
    });
    return result;
  }
  async function scheduleScope(scope) {
    clearScopeTimer(scope.key);
    if (disposed)
      return;
    const state = await readState(scope.directory, scope.sessionID);
    const current = now();
    let earliest;
    for (const job of state.jobs || []) {
      if (!eligibleRuntimeJob(job))
        continue;
      const intervalMs = Math.max(0, Number(job?.intervalMs || 0));
      if (intervalMs === 0)
        continue;
      const candidate = dueAt2(job, current);
      if (candidate <= current)
        continue;
      if (!earliest || candidate < earliest)
        earliest = candidate;
    }
    if (!earliest)
      return;
    const delay = Math.max(0, earliest - current);
    const token = Symbol(scope.key);
    const handle = setTimer(() => {
      const pending = enqueueScope(scope, async () => {
        const currentTimer = timers.get(scope.key);
        if (!currentTimer || currentTimer.token !== token)
          return { handled: false, reason: "stale-timer" };
        timers.delete(scope.key);
        if (idle.get(scope.key) !== true)
          return { handled: true, dispatched: false, reason: "not-idle" };
        return await runDueAction(scope);
      });
      pending.catch(report);
      return pending;
    }, delay);
    handle?.unref?.();
    timers.set(scope.key, { handle, token, dueAt: earliest });
    return earliest;
  }
  async function dispatchJob(scope, job) {
    const kind = actionKind(job?.action, job);
    if (kind === "command") {
      const [command, argumentsText] = commandParts(job.action);
      const request = {
        sessionID: scope.sessionID,
        command,
        arguments: argumentsText || undefined
      };
      await options.command(request);
      return { kind, request };
    }
    const text = promptText(job);
    const request = { sessionID: scope.sessionID, text };
    if (requireBusyBeforeIdle)
      awaitingBusy.add(scope.key);
    try {
      await options.prompt(request);
    } catch (error) {
      awaitingBusy.delete(scope.key);
      throw error;
    }
    return { kind: "prompt", request, text };
  }
  async function runDueAction(scope) {
    const state = await readState(scope.directory, scope.sessionID);
    const current = now();
    const due = (state.jobs || []).filter((candidate) => eligibleRuntimeJob(candidate) && dueAt2(candidate, current) <= current);
    const job = due.find(runNowRequested) || due[0];
    if (!job) {
      await scheduleScope(scope);
      return { handled: true, dispatched: false };
    }
    delete job.runNowRequestedAt;
    job.lastRunAt = current;
    job.runCount = (job.runCount || 0) + 1;
    if (job.maxRuns > 0 && job.runCount >= job.maxRuns)
      job.enabled = false;
    state.jobs = (state.jobs || []).map((candidate) => candidate.id === job.id ? job : candidate);
    await writeState(scope.directory, scope.sessionID, state);
    idle.set(scope.key, false);
    await scheduleScope(scope);
    const dispatched = await dispatchJob(scope, job);
    return { handled: true, dispatched: true, job, ...dispatched };
  }
  async function addPromptLoop(event) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    return await enqueueScope(scope, async () => {
      const parsed = parseLoopArgs(event.arguments || "");
      if (!parsed.ok)
        return { handled: true, accepted: false, reason: "parse", error: parsed.error };
      const blockers = unsupportedRuntimeJob(parsed.job, supportsCommand);
      if (blockers.length)
        return { handled: true, accepted: false, reason: "unsupported", blockers };
      parsed.job.createdAt = new Date(now()).toISOString();
      parsed.job.lastRunAt = parsed.job.immediate === false ? now() : 0;
      parsed.job.name = jobName3(parsed.job);
      const state = await readState(scope.directory, scope.sessionID);
      const jobs = Array.isArray(state.jobs) ? state.jobs : [];
      if (!parsed.job.multi) {
        state.jobs = jobs.filter((job) => jobName3(job) !== parsed.job.name);
      } else {
        state.jobs = jobs;
      }
      state.jobs.push(parsed.job);
      await writeState(scope.directory, scope.sessionID, state);
      await scheduleScope(scope);
      return { handled: true, accepted: true, job: parsed.job };
    });
  }
  async function statusPromptLoops(event) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    return await enqueueScope(scope, async () => {
      const status = formatOpenCode2LoopStatus(await readState(scope.directory, scope.sessionID), now());
      const request = { sessionID: scope.sessionID, text: status.text, noReply: true };
      await options.prompt(request);
      return { handled: true, accepted: true, status, request };
    });
  }
  async function runPromptLoopsNow(event) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    return await enqueueScope(scope, async () => {
      const target = commandTarget(event);
      const state = await readState(scope.directory, scope.sessionID);
      const requestedAt = Math.max(1, now());
      let count = 0;
      state.jobs = (state.jobs || []).map((job, index) => {
        if (!matchJob(job, target, index))
          return job;
        const resumed = { ...job, paused: false };
        if (!eligibleRuntimeJob(resumed))
          return job;
        count += 1;
        return { ...resumed, runNowRequestedAt: requestedAt };
      });
      await writeState(scope.directory, scope.sessionID, state);
      await scheduleScope(scope);
      return { handled: true, accepted: true, count, target, requestedAt: count ? requestedAt : undefined };
    });
  }
  async function updatePromptLoops(event, updater) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    return await enqueueScope(scope, async () => {
      const target = commandTarget(event);
      const state = await readState(scope.directory, scope.sessionID);
      let count = 0;
      state.jobs = (state.jobs || []).map((job, index) => {
        if (!matchJob(job, target, index))
          return job;
        count += 1;
        return updater(job);
      });
      await writeState(scope.directory, scope.sessionID, state);
      await scheduleScope(scope);
      return { handled: true, accepted: true, count, target };
    });
  }
  async function stopPromptLoops(event, forcedTarget) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    return await enqueueScope(scope, async () => {
      const target = forcedTarget || commandTarget(event);
      if (target.toLowerCase() === "all") {
        const state = await readState(scope.directory, scope.sessionID);
        const count = (state.jobs || []).length;
        await removeState(scope.directory, scope.sessionID);
        await scheduleScope(scope);
        return { handled: true, accepted: true, count, target };
      }
      const state = await readState(scope.directory, scope.sessionID);
      const before = (state.jobs || []).length;
      state.jobs = (state.jobs || []).filter((job, index) => !matchJob(job, target, index));
      await writeState(scope.directory, scope.sessionID, state);
      await scheduleScope(scope);
      return { handled: true, accepted: true, count: before - state.jobs.length, target };
    });
  }
  async function runIdlePrompt(event) {
    const scope = scopeFrom3(event);
    if (!scope)
      return { handled: false, reason: "missing-scope" };
    idle.set(scope.key, true);
    return await enqueueScope(scope, () => runDueAction(scope));
  }
  async function onEvent(event) {
    const scope = scopeFrom3(event);
    if (event?.kind === "command" && event?.action === "executed") {
      if (scope)
        idle.set(scope.key, false);
      if (event?.name === "loop")
        return addPromptLoop(event);
      if (event?.name === "loop-status")
        return statusPromptLoops(event);
      if (event?.name === "loop-now")
        return runPromptLoopsNow(event);
      if (event?.name === "loop-pause")
        return updatePromptLoops(event, (job) => ({ ...job, paused: true }));
      if (event?.name === "loop-resume")
        return updatePromptLoops(event, (job) => ({ ...job, paused: false, lastRunAt: 0 }));
      if (["loop-stop", "loop-remove"].includes(event?.name))
        return stopPromptLoops(event);
      if (event?.name === "loop-clear")
        return stopPromptLoops(event, "all");
    }
    if (event?.kind === "session" && event?.action === "idle") {
      if (requireBusyBeforeIdle && scope && awaitingBusy.has(scope.key)) {
        return { handled: true, dispatched: false, reason: "awaiting-busy" };
      }
      return runIdlePrompt(event);
    }
    if (event?.kind === "session" && event?.action === "status" && scope) {
      if (event.status === "busy" || event.status === "retry") {
        awaitingBusy.delete(scope.key);
        idle.set(scope.key, false);
        return await enqueueScope(scope, async () => {
          await scheduleScope(scope);
          return { handled: true, dispatched: false };
        });
      }
      if (event.status === "idle") {
        if (requireBusyBeforeIdle) {
          if (awaitingBusy.has(scope.key)) {
            return { handled: true, dispatched: false, reason: "awaiting-busy" };
          }
          return runIdlePrompt(event);
        }
        idle.set(scope.key, true);
        return await enqueueScope(scope, async () => {
          await scheduleScope(scope);
          return { handled: true, dispatched: false };
        });
      }
      return { handled: false };
    }
    if (event?.kind === "session" && event?.action === "deleted" && scope) {
      clearScope(scope);
      return { handled: true, disposedScope: true };
    }
    if (event?.kind === "message" && event?.action === "updated" && scope) {
      if (event.role === "user" || event.role === "assistant" && !event.completedAt)
        idle.set(scope.key, false);
      return { handled: false };
    }
    if (event?.kind === "server" && event?.action === "disposed") {
      await dispose();
      return { handled: true, disposed: true };
    }
    return { handled: false };
  }
  async function dispose() {
    if (disposed)
      return false;
    disposed = true;
    for (const { handle } of timers.values()) {
      try {
        clearTimer(handle);
      } catch {}
    }
    timers.clear();
    idle.clear();
    awaitingBusy.clear();
    const pending = [...queues.values()];
    if (pending.length)
      await Promise.allSettled(pending);
    queues.clear();
    return true;
  }
  return Object.freeze({
    onEvent,
    addPromptLoop,
    statusPromptLoops,
    runPromptLoopsNow,
    updatePromptLoops,
    stopPromptLoops,
    runIdlePrompt,
    dispose,
    scheduledCount: () => timers.size
  });
}

// src/source/opencode2/host-contract.js
function normalizePrompt(input) {
  const sessionID = String(input?.sessionID || "").trim();
  const text = String(input?.text || "");
  if (!sessionID)
    throw new TypeError("prompt requires a session ID");
  if (!text.trim())
    throw new TypeError("prompt requires text");
  return Object.freeze({
    sessionID,
    text,
    agent: input?.agent,
    model: input?.model,
    noReply: input?.noReply === true
  });
}
function normalizeCommand(input) {
  const sessionID = String(input?.sessionID || "").trim();
  const command = String(input?.command || "").trim().replace(/^\/+/, "");
  if (!sessionID)
    throw new TypeError("command requires a session ID");
  if (!command)
    throw new TypeError("command requires a command name");
  return Object.freeze({
    sessionID,
    command,
    arguments: input?.arguments === undefined ? undefined : String(input.arguments),
    agent: input?.agent,
    model: input?.model,
    delivery: input?.delivery,
    resume: input?.resume
  });
}
function createOpenCode2HostContract(options = {}) {
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : async () => {};
  let started = false;
  let disposed = false;
  let hostDisposed = false;
  const bridge = createOpenCode2EventBridge({
    directory: options.directory,
    onError: options.onError,
    onEvent: async (event, runtime) => {
      if (event.kind === "server" && event.action === "disposed")
        hostDisposed = true;
      await onEvent(event, runtime);
    }
  });
  async function start() {
    if (disposed)
      throw new Error("OpenCode 2 host contract is disposed");
    if (started)
      return false;
    if (typeof options.subscribe !== "function")
      throw new TypeError("subscribe must be a function");
    if (typeof options.sendPrompt !== "function")
      throw new TypeError("sendPrompt must be a function");
    await bridge.attach(options.subscribe);
    started = true;
    return true;
  }
  async function prompt(input) {
    if (disposed || hostDisposed)
      throw new Error("OpenCode 2 host contract is unavailable");
    if (!started)
      throw new Error("OpenCode 2 host contract is not started");
    const request = normalizePrompt(input);
    const runtime = bridge.runtimeManager.observeExternal(request.sessionID);
    return await options.sendPrompt(Object.freeze({ ...request, runtime }));
  }
  async function command(input) {
    if (disposed || hostDisposed)
      throw new Error("OpenCode 2 host contract is unavailable");
    if (!started)
      throw new Error("OpenCode 2 host contract is not started");
    if (typeof options.sendCommand !== "function")
      throw new Error("OpenCode 2 session.command capability is unavailable");
    const request = normalizeCommand(input);
    const runtime = bridge.runtimeManager.observeExternal(request.sessionID);
    return await options.sendCommand(Object.freeze({ ...request, runtime }));
  }
  async function dispose(reason = "host-contract-disposed") {
    if (disposed)
      return false;
    disposed = true;
    await bridge.dispose(reason);
    return true;
  }
  return Object.freeze({
    start,
    prompt,
    command,
    dispose,
    runtimeManager: bridge.runtimeManager,
    isStarted: () => started,
    isDisposed: () => disposed,
    isHostDisposed: () => hostDisposed
  });
}

// src/source/opencode2/runtime-adapter.js
function promptRequest(request) {
  const value = {
    sessionID: request.sessionID
  };
  if (request.noReply === true) {
    value.noReply = true;
    value.parts = [{ type: "text", text: request.text }];
    value.text = request.text;
    value.resume = false;
  } else {
    value.text = request.text;
  }
  if (request.agent !== undefined)
    value.agent = request.agent;
  if (request.model !== undefined)
    value.model = request.model;
  return value;
}
function commandRequest(request) {
  const value = {
    sessionID: request.sessionID,
    name: request.command,
    command: request.command
  };
  if (request.arguments !== undefined) {
    value.arguments = request.arguments;
    value.text = request.arguments;
  }
  if (request.agent !== undefined)
    value.agent = request.agent;
  if (request.model !== undefined)
    value.model = request.model;
  if (request.delivery !== undefined)
    value.delivery = request.delivery;
  if (request.resume !== undefined)
    value.resume = request.resume;
  return value;
}
function createOpenCode2RuntimeAdapter(ctx, options = {}) {
  const capabilities = inspectOpenCode2Context(ctx);
  if (!capabilities.eventSubscribe)
    throw new Error("OpenCode 2 event.subscribe capability is unavailable");
  if (!capabilities.sessionPrompt)
    throw new Error("OpenCode 2 session.prompt capability is unavailable");
  const subscribe = options.eventSubscribeStyle === "stream" ? () => ctx.event.subscribe() : ctx.event.subscribe.bind(ctx.event);
  const host = createOpenCode2HostContract({
    directory: options.directory,
    subscribe,
    sendPrompt: (request) => ctx.session.prompt(promptRequest(request)),
    sendCommand: capabilities.sessionCommand ? (request) => ctx.session.command(commandRequest(request)) : undefined,
    onEvent: options.onEvent,
    onError: options.onError
  });
  return Object.freeze({
    start: () => host.start(),
    prompt: (request) => host.prompt(request),
    command: (request) => host.command(request),
    dispose: (reason = "runtime-adapter-disposed") => host.dispose(reason),
    runtimeManager: host.runtimeManager,
    isStarted: host.isStarted,
    isDisposed: host.isDisposed,
    isHostDisposed: host.isHostDisposed
  });
}

// src/source/opencode2/experimental.js
var OPENCODE_LOOP_V2_PLUGIN_ID = "bybrawe.opencode-loop.v2.experimental";
var OpenCodeLoopV2ExperimentalPlugin = {
  id: OPENCODE_LOOP_V2_PLUGIN_ID,
  async setup(ctx) {
    if (typeof ctx?.session?.hook === "function")
      return OpenCodeLoopNativePlugin.setup(ctx);
    const capabilities = inspectOpenCode2Context(ctx);
    if (!capabilities.commandTransform) {
      throw new Error("OpenCode 2 command.transform capability is unavailable");
    }
    let promptRuntime;
    let diagnosticsRuntime;
    const hostVersion = String(ctx?.app?.version || "").trim();
    const promiseStreamHost = /^2\./.test(hostVersion);
    const requireBusyBeforeIdle = promiseStreamHost;
    const logRuntime = createOpenCode2LogRuntime();
    const runtimeDirectory = String(ctx?.location?.directory || ctx?.options?.directory || "").trim() || undefined;
    const onRuntimeEvent = async (event) => {
      const promptResult = await promptRuntime?.onEvent(event);
      await logRuntime.record(event, promptResult);
      if (promptResult?.handled)
        return promptResult;
      return await diagnosticsRuntime?.onEvent(event) ?? promptResult;
    };
    const commandRegistration = await ctx.command.transform((draft) => {
      return registerOpenCode2LoopCommands(draft, {
        execute: async ({ name, sessionID, arguments: argumentsText, delivery }) => {
          if (!promptRuntime || !diagnosticsRuntime) {
            throw new Error("OpenCode Loop V2 runtime is not ready");
          }
          const commandEvent = Object.freeze({
            kind: "command",
            action: "executed",
            sessionID: String(sessionID || ""),
            directory: runtimeDirectory,
            name,
            arguments: argumentsText,
            delivery
          });
          const result = await onRuntimeEvent(commandEvent);
          if (result?.handled && result?.accepted && ["loop", "loop-now", "loop-resume"].includes(name)) {
            await onRuntimeEvent(Object.freeze({
              kind: "session",
              action: "idle",
              sessionID: String(sessionID || ""),
              directory: runtimeDirectory
            }));
          }
          return result;
        }
      });
    });
    if (!capabilities.eventSubscribe || !capabilities.sessionPrompt) {
      await commandRegistration?.dispose?.();
      return;
    }
    const runtime = createOpenCode2RuntimeAdapter(ctx, {
      directory: runtimeDirectory,
      onEvent: onRuntimeEvent,
      eventSubscribeStyle: promiseStreamHost ? "stream" : "auto"
    });
    promptRuntime = createOpenCode2PromptRuntime({
      prompt: (request) => runtime.prompt(request),
      command: capabilities.sessionCommand ? (request) => runtime.command(request) : undefined,
      requireBusyBeforeIdle
    });
    diagnosticsRuntime = createOpenCode2DiagnosticsRuntime({
      prompt: (request) => runtime.prompt(request)
    });
    try {
      await runtime.start();
    } catch (error) {
      await promptRuntime?.dispose?.().catch(() => {
        return;
      });
      await commandRegistration?.dispose?.().catch(() => {
        return;
      });
      throw error;
    }
    return async () => {
      await promptRuntime?.dispose?.();
      await runtime.dispose("plugin-cleanup");
      await commandRegistration?.dispose?.();
    };
  }
};
var experimental_default = OpenCodeLoopV2ExperimentalPlugin;

// src/source/server.js
async function OpenCodeLoopPlugin(...args) {
  const { default: legacy } = await import(new URL("./v1.js", import.meta.url).href);
  return legacy(...args);
}
var OPENCODE_LOOP_PLUGIN_ID = "@bybrawe/opencode-loop";
var OpenCodeLoopPluginModule = Object.freeze({
  id: OPENCODE_LOOP_PLUGIN_ID,
  server: OpenCodeLoopPlugin,
  setup: (context) => experimental_default.setup(context)
});
var server_default = OpenCodeLoopPluginModule;
export {
  OPENCODE_LOOP_PLUGIN_ID,
  OpenCodeLoopPlugin,
  OpenCodeLoopPluginModule,
  experimental_default as OpenCodeLoopV2ExperimentalPlugin,
  server_default as default
};
