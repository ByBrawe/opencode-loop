import { promises as fs } from "node:fs"
import path from "node:path"
import { safeID } from "../core/args.js"
import { decoratePrompt, isGoalJob } from "../core/jobs.js"
import { stateDir, ensureDir, ensureStateDir } from "../core/state.js"
import { appendLoopLog as defaultAppendLoopLog, readSmallTextFile as defaultReadSmallTextFile, runProcess as defaultRunProcess } from "../core/process.js"
import { buildGoalPrompt as defaultBuildGoalPrompt } from "./goal-runtime.js"

const MAX_SCAN_FILES = 200
const MAX_SCAN_BYTES = 2_000_000

function requireFunction(value, name) {
  if (typeof value !== "function") throw new TypeError(`createJobWorkspaceRuntime requires ${name}`)
  return value
}

export function dangerousShell(command) {
  const text = String(command || "").toLowerCase()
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
    /\bdeploy\b.*\bproduction\b/,
  ].some((pattern) => pattern.test(text))
}

export function createJobWorkspaceRuntime(options = {}) {
  const toast = requireFunction(options.toast, "toast")
  const runProcess = typeof options.runProcess === "function" ? options.runProcess : defaultRunProcess
  const appendLoopLog = typeof options.appendLoopLog === "function" ? options.appendLoopLog : defaultAppendLoopLog
  const readSmallTextFile = typeof options.readSmallTextFile === "function" ? options.readSmallTextFile : defaultReadSmallTextFile
  const buildGoalPrompt = typeof options.buildGoalPrompt === "function" ? options.buildGoalPrompt : defaultBuildGoalPrompt

  async function buildPrompt(directory, job) {
    if (isGoalJob(job)) return await buildGoalPrompt(directory, job)
    const sections = []
    if (job.promptFile) {
      const text = await readSmallTextFile(path.resolve(directory, job.promptFile))
      if (text.trim()) sections.push(`Instructions from ${job.promptFile}:\n${text.trim()}`)
      else sections.push(`Prompt file ${job.promptFile} was requested but could not be read. Continue from the regular action instead.`)
    }
    if (job.action) sections.push(decoratePrompt(job))
    for (const file of job.includeFiles || []) {
      const text = await readSmallTextFile(path.resolve(directory, file), 80_000)
      if (text.trim()) sections.push(`Context from ${file}:\n${text.trim().slice(0, 20_000)}`)
    }
    return sections.join("\n\n---\n\n") || decoratePrompt(job)
  }

  async function ensureBranch(directory, job, client, sessionID, isCurrent = () => true) {
    if (!job.branch || job.branchDone || !await isCurrent()) return job
    const branch = safeID(job.branch)
    const successful = result => result.code === 0 && !result.timedOut && !result.outputTruncated
    const inRepo = await runProcess("git", ["rev-parse", "--is-inside-work-tree"], directory, 10_000)
    if (!await isCurrent()) return job
    if (!successful(inRepo)) { job.branchDone = false; job.branchUnavailable = true; return job }
    let result = await runProcess("git", ["switch", branch], directory, 30_000)
    if (!await isCurrent()) return job
    // A timeout, truncated result or failed spawn cannot establish that the
    // first switch failed cleanly. Do not start another Git mutation on it.
    if (Number.isInteger(result.code) && result.code > 0 && ![124, 125].includes(result.code) && !result.timedOut && !result.outputTruncated) {
      result = await runProcess("git", ["switch", "-c", branch], directory, 30_000)
      if (!await isCurrent()) return job
    }
    job.branchDone = successful(result)
    if (job.branchDone) delete job.branchUnavailable
    else job.branchUnavailable = true
    await toast(client, job.branchDone ? `Loop branch active: ${branch}` : `Could not switch/create branch: ${branch}`, job.branchDone ? "success" : "warning")
    await appendLoopLog(directory, "branch", { sessionID, branch, code: result.code })
    return job
  }

  async function snapshotPaths(directory, files) {
    const snapshot = {}
    for (const file of files || []) {
      try {
        const stat = await fs.stat(path.resolve(directory, file))
        snapshot[file] = `${stat.mtimeMs}:${stat.size}`
      } catch { snapshot[file] = "missing" }
    }
    return snapshot
  }

  async function watchChanged(directory, job) {
    if (!job.watchPaths?.length) return false
    const next = await snapshotPaths(directory, job.watchPaths)
    const previous = job.watchSnapshot || {}
    const changed = job.watchPaths.some((file) => previous[file] !== next[file])
    if (changed) job.watchSnapshot = next
    return changed
  }

  async function fileContains(filePath, needle) {
    try {
      const stat = await fs.stat(filePath)
      if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) return false
      return (await fs.readFile(filePath, "utf8")).includes(needle)
    } catch { return false }
  }

  async function untilReached(directory, job) {
    if (!job.until) return false
    // Goal contracts/archives/leases can contain the configured marker too.
    // None of this control state proves completion of user-project work.
    const controlRoots = new Set([
      stateDir(directory),
      ...["goals", "goal-locks", "goal-handoff-locks", "goal-sequences"]
        .map((name) => path.join(directory, ".opencode", name)),
    ].map((root) => path.resolve(root).toLowerCase()))
    const files = ["progress.md", "PROGRESS.md", "todo.md", "TODO.md", "todolist.md", "TODOLIST.md", path.join(".opencode", "opencode-loop", "until.txt")]
    for (const file of files) if (await fileContains(path.resolve(directory, file), job.until)) return true
    let scanned = 0
    async function walk(current) {
      if (scanned >= MAX_SCAN_FILES) return false
      let entries
      try { entries = await fs.readdir(current, { withFileTypes: true }) } catch { return false }
      for (const entry of entries) {
        if (scanned >= MAX_SCAN_FILES) return false
        if ([".git", "node_modules", "dist", "build", ".next", "coverage"].includes(entry.name)) continue
        const full = path.join(current, entry.name)
        // Keep the explicit until.txt marker above, but never scan plugin state.
        if (controlRoots.has(path.resolve(full).toLowerCase())) continue
        if (entry.isDirectory()) { if (await walk(full)) return true }
        else if (entry.isFile() && /\.(md|txt|json|yaml|yml)$/i.test(entry.name)) { scanned++; if (await fileContains(full, job.until)) return true }
      }
      return false
    }
    return await walk(directory)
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
    const inRepo = await runProcess("git",["rev-parse","--is-inside-work-tree"],directory,10000);
    if (!await valid()) return "review";
    if (inRepo.code!==0) return fail("repository",inRepo.code);
    const status = await runProcess("git",["status","--short"],directory,30000);
    if (!await valid()) return "review";
    if (status.code!==0) return fail("status",status.code);
    if (!status.stdout.trim()) { delete job.lastCheckpointError; return "clean"; }
    const diff = await runProcess("git",["diff","--binary"],directory,120000);
    if (!await valid()) return "review";
    if (diff.code!==0) return fail("diff",diff.code);
    const staged = await runProcess("git",["diff","--cached","--binary"],directory,120000);
    if (!await valid()) return "review";
    if (staged.code!==0) return fail("staged-diff",staged.code);
    const timestamp = new Date().toISOString().replace(/[:.]/g,"-");
    const checkpointDir = path.join(stateDir(directory),"checkpoints",safeID(sessionID));
    await ensureStateDir(directory);
    await ensureDir(checkpointDir);
    if (!await valid()) return "review";
    const prefix = timestamp+"-"+safeID(job.name||job.id)+"-"+Math.random().toString(36).slice(2,10);
    try {
      await fs.writeFile(path.join(checkpointDir,prefix+".status.txt"),status.stdout+status.stderr,{flag:"wx",mode:0o600});
      if (!await valid()) return "review";
      await fs.writeFile(path.join(checkpointDir,prefix+".patch"),diff.stdout+"\n"+staged.stdout,{flag:"wx",mode:0o600});
    } catch(error) { return fail("write",String(error?.code||"unknown")); }
    if (!await valid()) return "review";
    if (job.gitCheckpoint) {
      const added=await runProcess("git",["add","-A"],directory,120000);
      if (!await valid()) return "review";
      if (added.code!==0) return fail("add",added.code);
      const committed=await runProcess("git",["commit","-m","chore: opencode loop checkpoint "+timestamp],directory,120000);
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
    createCheckpoint,
  }
}
