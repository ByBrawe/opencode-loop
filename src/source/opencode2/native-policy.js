import { stat } from "node:fs/promises"
import path from "node:path"
import { runShellCommand, appendLoopLog } from "../core/process.js"
import { createJobWorkspaceRuntime, dangerousShell } from "../runtime/job-workspace.js"
import { inspectTaskChecklist } from "../runtime/checklist-completion.js"

export function createNativeJobPolicy(options = {}) {
  const now = options.now || Date.now
  const run = options.runShellCommand || runShellCommand
  const workspace = options.workspace || createJobWorkspaceRuntime({ toast: async () => {} })

  function pause(job, reason, failed = false) {
    job.paused = true
    job.pauseReason = reason
    if (failed) job.failureCount = (job.failureCount || 0) + 1
    return false
  }

  async function shell(scope, job, command, phase) {
    if (job.safe && dangerousShell(command)) {
      return { code: -1, stdout: "", stderr: `Blocked ${phase} by --safe command guard`, blocked: true }
    }
    const result = await run(command, scope.directory, Math.max(1, Number(job.timeoutMs) || 120_000))
    await appendLoopLog(scope.directory, `v2-${phase}`, {
      sessionID: scope.sessionID, job: job.name || job.id, code: result.code,
      output: String(result.stdout || "").slice(-8000), error: String(result.stderr || "").slice(-8000),
    })
    return result
  }

  async function checkStop(scope, job) {
    const created = Date.parse(job.createdAt)
    if (job.maxRuntimeMs > 0 && Number.isFinite(created) && now() - created >= job.maxRuntimeMs) {
      job.enabled = false
      return pause(job, "max-runtime")
    }
    if (job.stopFile) {
      try {
        await stat(path.resolve(scope.directory, job.stopFile))
        job.enabled = false
        return pause(job, "stop-file")
      } catch (error) { if (error?.code !== "ENOENT") throw error }
    }
    if (await workspace.untilReached(scope.directory, job)) {
      job.enabled = false
      return pause(job, "until-reached")
    }
    if (job.untilChecklistComplete) {
      const checklist = await inspectTaskChecklist(scope.directory, job.progressFile)
      job.checklistStatus = { status: checklist.status, total: checklist.total, pending: checklist.pending }
      if (checklist.status === "unavailable") {
        job.lastChecklistError = checklist.reason
        return pause(job, "checklist-unavailable")
      }
      delete job.lastChecklistError
      if (checklist.status === "complete" && (!job.verifyCommand || (job.lastVerifyAt > 0 && job.lastVerifyCode === 0 && job.lastVerifyChecklistDigest === checklist.digest))) {
        job.enabled = false
        job.checklistCompletedAt = now()
        return pause(job, "checklist-complete")
      }
    }
    return true
  }

  async function prepare(scope, job, isCurrent = () => true) {
    if (!await checkStop(scope, job) || !await isCurrent()) return false
    if (job.dryRun) return true
    if (job.preflightCommand) {
      const result = await shell(scope, job, job.preflightCommand, "preflight")
      job.lastPreflightCode = result.code
      if (result.code !== 0) return pause(job, "preflight-failed", true)
    }
    if (!await isCurrent()) return false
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
      delete job.lastVerifyChecklistDigest
      const before = job.untilChecklistComplete ? await inspectTaskChecklist(scope.directory, job.progressFile) : undefined
      if (!await isCurrent()) return "review";
      if (before?.status === "unavailable") {
        job.lastChecklistError = before.reason
        pause(job, "checklist-unavailable")
        return "checklist-unavailable";
      }
      const result = await shell(scope, job, job.verifyCommand, "verify")
      if (!await isCurrent()) return "review";
      job.lastVerifyCode = result.code
      job.lastVerifyAt = now()
      job.lastVerifyOutput = `${result.stdout || ""}\n${result.stderr || ""}`.trim().slice(-8000)
      if (result.code !== 0) {
        delete job.lastVerifyChecklistDigest
        job.failureCount = (job.failureCount || 0) + 1
        if (result.blocked || result.timedOut || result.outputTruncated || job.pauseOnVerifyFail || (job.maxFailures > 0 && job.failureCount >= job.maxFailures)) pause(job, "verification-failed")
        return "verification-failed";
      }
      job.failureCount = 0
      if (job.untilChecklistComplete) {
        const verified = await inspectTaskChecklist(scope.directory, job.progressFile)
        if (!await isCurrent()) return "review";
        if (!before || verified.status === "unavailable" || before.digest !== verified.digest) {
          delete job.lastVerifyChecklistDigest
          pause(job, "checklist-changed-during-verification")
          return "checklist-changed-during-verification";
        }
        job.lastVerifyChecklistDigest = verified.digest
      }
    }
    if (!await isCurrent()) return "review";
    if (job.postrunCommand) {
      const result = await shell(scope, job, job.postrunCommand, "postrun")
      if (!await isCurrent()) return "review";
      job.lastPostrunCode = result.code
      if (result.code !== 0) {
        pause(job, "postrun-failed", true)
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
    if (!job.notifyCommand || job.dryRun) return
    // Placeholders are data, not a route for event/error strings to become shell syntax.
    const literal = (value) => String(value || "").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 160)
    const command = String(job.notifyCommand).replace(/\{reason\}/g, literal(reason)).replace(/\{job\}/g, literal(job.name || job.id))
    await shell(scope, job, command, "notify")
  }

  return {
    pause, checkStop, prepare, finish, notify, shell,
    buildPrompt: workspace.buildPrompt,
    snapshotPaths: workspace.snapshotPaths,
    watchChanged: workspace.watchChanged,
  }
}
