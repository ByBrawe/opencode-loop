import { goalStatusText, isGoalJob } from "../core/jobs.js"
import {
  inferredScheduleMode,
  jobDueAt,
  jobRunnable,
  scheduleDescription,
} from "../runtime/schedule-policy.js"

// The panel reports only what Loop actually persisted. It never renders a
// completion percentage, a throughput estimate or a dispatch promise: "due" is
// a clock fact while "waiting for idle" is an admission fact, and collapsing
// the two into one countdown is exactly the confusion `/loop-status` exists to
// avoid.
const MAX_JOBS = 6
const MAX_NAME = 18
const OVERDUE_AFTER_MS = 30_000

function truncate(value, max) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim()
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`
}

function count(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0
}

// Words stay spelled out and only the magnitudes compress. Goal uses the same
// split: readable labels, compact figures. Abbreviating the labels instead
// ("r12 f0") made the panel unreadable without a legend, and a status surface
// that needs decoding is a worse status surface.
function compactNumber(value) {
  const n = Math.max(0, Number(value) || 0)
  if (n < 1_000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1_000).toFixed(n < 10_000 ? 1 : 0)}K`
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)}M`
  return `${(n / 1_000_000_000).toFixed(2)}B`
}

function jobName(job) {
  // Names and IDs are user-controlled, including quoted multiline --name.
  // Never allow them to impersonate an informational line in the TUI.
  return truncate(job?.name || job?.id || "job", MAX_NAME)
}

function failureReason(job) {
  // Current native jobs persist pauseReason. lastFailureReason is a
  // legacy fallback; sanitize both for multi-line/error-text injection.
  return truncate(job?.pauseReason || job?.lastFailureReason || "", 160)
}

// `durationToText` only names a unit when the value divides exactly, which suits
// schedule definitions but never a live countdown. The panel repaints every two
// seconds, so it needs its own rounding or it would read "288097ms".
function humanDuration(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0))
  if (value < 1000) return `${value}ms`
  const seconds = Math.floor(value / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

// Mirrors schedule-policy's scheduleState() but renders the countdown with
// humanDuration. The qualitative wording is kept identical so the panel and
// `/loop-status` never disagree about why a job has not run.
export function sidebarJobState(job, availability) {
  if (job?.v2Run) return job.stopRequested ? "stopping" : "reserved"
  // Check permanent scheduling exclusions before pause, including terminal goal jobs.
  if (!jobRunnable(job?.paused ? { ...job, paused: false } : job)) return "stopped"
  if (job?.paused) return "paused"
  if (!availability.streamAvailable) return "waiting-stream"
  if (availability.reserved) return "waiting-reservation"
  return "runnable"
}

export function describeScheduleState(job, current, availability) {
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
  if (Number(job?.runNowRequestedAt || 0) > 0) return "due now; waiting for idle"

  const mode = inferredScheduleMode(job)
  const runnable = jobRunnable(job)
  if (!runnable) return "not runnable"

  const dueAt = jobDueAt(job, current)
  if (!Number.isFinite(dueAt)) return mode === "watch" ? "waiting for watched change" : "not scheduled"
  if (dueAt <= current) return mode === "idle" ? "waiting for idle" : "due; waiting for idle"
  return `due in ${humanDuration(dueAt - current)}`
}

export function describeLastFinalization(job) {
  if (typeof job?.lastFinalization !== "string") return ""
  const value = truncate(job.lastFinalization.replace(/[\u0000-\u001f\u007f-\u009f]/g, " "), 60)
  return value ? "last result: " + value : ""
}

function describeJob(job, current, availability) {
  const parts = []
  // watchPaths can contain arbitrary filenames/newlines; keep one bounded line.
  parts.push(truncate(scheduleDescription(job), 90))
  const runnable = sidebarJobState(job,availability) === "runnable"

  // An overdue runnable job is the highest-value signal: it is the state that
  // looks like a dead loop in `/loop-status` while the host is merely busy.
  const dueAt = jobDueAt(job, current)
  const overdueMs = runnable && Number.isFinite(dueAt) ? current - dueAt : Number.POSITIVE_INFINITY
  // Number.isFinite matters: an unscheduled job yields Infinity, and
  // Infinity >= threshold would otherwise render "overdue unknown".
  if (Number.isFinite(overdueMs) && overdueMs >= OVERDUE_AFTER_MS) {
    parts.push(`! overdue ${humanDuration(overdueMs)}`)
  }
  parts.push(describeScheduleState(job, current, availability))

  parts.push(`runs ${compactNumber(count(job?.runCount))}`)
  parts.push(`fail ${compactNumber(count(job?.failureCount))}`)
  const result = describeLastFinalization(job)
  if (result) parts.push(result)
  if (job?.safe) parts.push("safe")
  if (job?.askNever) parts.push("ask-never")
  if (job?.noOverlap) parts.push("no-overlap")
  return parts.join(" · ")
}

export function formatLoopSidebar(state, current = Date.now(), options = {}) {
  const jobs = Array.isArray(state?.jobs) ? state.jobs.filter((job) => job && typeof job === "object") : []
  if (!jobs.length) return "OpenCode Loop\nNo loop jobs" + (options.liveReserved ? "\nSession reservation active" : "") + (options.streamAvailable === false ? "\nScheduler unavailable" : "")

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

  const lines = ["OpenCode Loop", summary.join(" · ")]
  for (const job of jobs.slice(0, MAX_JOBS)) {
    const mark = isGoalJob(job) ? `goal:${truncate(goalStatusText(job) || "unknown", 20)}` : jobKindLabel(job)
    lines.push(`${jobName(job)} · ${mark} · ${describeJob(job, current, availability)}`)
  }
  if (jobs.length > MAX_JOBS) lines.push(`… +${jobs.length - MAX_JOBS} more`)

  // Surface the persisted reason a job went quiet. These are the same codes
  // written to loop.log, so the panel and the log can be correlated directly.
  const failures = jobs.map((job) => [jobName(job), failureReason(job)]).filter(([, reason]) => reason)
  for (const [name, reason] of failures.slice(0, 3)) lines.push(`! ${reason} (${truncate(name, MAX_NAME)})`)
  if (failures.length > 3) lines.push(`… +${failures.length - 3} more stop reason(s)`)

  return lines.join("\n")
}

// Only the transport kind. `jobLabel` already embeds the schedule and the
// action, which would duplicate the two most important fields on this line.
function jobKindLabel(job) {
  return truncate(String(job?.kind || "prompt").toLowerCase(), 12)
}
