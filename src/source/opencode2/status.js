import { describeScheduleState, sidebarJobState, describeLastFinalization } from "../tui/format.js"
import { goalStatusText, isGoalJob, jobLabel } from "../core/jobs.js"

export function formatOpenCode2LoopStatus(state, current = Date.now(), options = {}) {
  const jobs = Array.isArray(state?.jobs) ? state.jobs : []
  const availability={reserved:Boolean(options.liveReserved||jobs.some(job=>job.v2Run)),streamAvailable:options.streamAvailable!==false};
  const lines = jobs.length
    ? jobs.map((job, index) => {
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
          !job.maxRuns && !job.maxRuntimeMs && !job.until && !job.stopFile && !job.untilChecklistComplete ? "unlimited" : undefined,
        ].filter(Boolean).join(",")
        return `${index + 1}. ${job.id}${job.name ? ` (${job.name})` : ""}: ${jobLabel(job)} | runs=${job.runCount || 0} | failures=${job.failureCount || 0} | ${schedule} | ${flags}${describeLastFinalization(job) ? " | " + describeLastFinalization(job) : ""}`
      })
    : ["No active loop jobs."]

  return Object.freeze({
    jobs,
    text: `OpenCode loop status:\n${lines.join("\n")}${jobs.length ? "\nHost controls: run /loop-stop <name-or-id> or /loop-clear to stop jobs; asking the model to print those commands does not execute them." : ""}`,
  })
}
