import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"

// User-configured host commands, not model tools. No OpenCode session is aborted.
export function createNativeShellHost({ directory, onTerminal, onError = () => {} } = {}) {
  if (!directory || typeof onTerminal !== "function") throw new TypeError("Native shell requires directory and onTerminal")
  const tasks = new Set();
  let uncertainTermination = false;
  let disposed = false;
  let disposal
  const report = (error) => { try { onError(error) } catch {} }
  const tail = (text, data) => (text + String(data)).slice(-64_000)

  function terminate(task) {
    if (task.termination) return task.termination
    if (task.settled || !task.child.pid) return Promise.resolve()
    const pid = task.child.pid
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
        try { process.kill(-pid, "SIGTERM") } catch { try { task.child.kill("SIGTERM") } catch {} }
        // A descendant can ignore SIGTERM and close all inherited pipes. The
        // shell's close event is not proof that its process group has stopped.
        // Keep escalation alive and await it before publishing a terminal.
        setTimeout(() => {
          try { process.kill(-pid, "SIGKILL") } catch (error) {
            if (error?.code !== "ESRCH") {
              task.terminationUncertain = true;
              uncertainTermination = true;
              report(error);
            }
          }
          resolve()
        }, 1000)
      }
    })
    return task.termination
  }

  async function dispatch(request) {
    if (disposed) throw new Error("Native shell is disposed")
    if (!request?.sessionID || typeof request.command !== "string" || !request.command.trim()) throw new TypeError("Native shell requires sessionID and command")
    const shellID = request.id || `shell_loop_${randomUUID().replaceAll("-", "")}`
    const child = spawn(request.command, { cwd: directory, shell: true, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    const task = { child, settled: false, timedOut: false, cancelled: false, stdout: "", stderr: "" }
    task.closed = new Promise((resolve) => { task.resolve = resolve })
    tasks.add(task)
    child.stdout?.on("data", (chunk) => { task.stdout = tail(task.stdout, chunk) })
    child.stderr?.on("data", (chunk) => { task.stderr = tail(task.stderr, chunk) })
    const delay = Number(request.timeoutMs)
    task.timer = setTimeout(() => { task.timedOut = true; terminate(task) }, Number.isFinite(delay) && delay > 0 ? Math.min(delay, 2_147_483_647) : 120_000)
    task.timer.unref?.()
    child.once("close", async (code, signal) => {
      task.settled = true
      clearTimeout(task.timer)
      await task.termination
      tasks.delete(task)
      const event = {
        kind: "shell", action: "ended", directory, sessionID: request.sessionID, shellID,
        status: task.timedOut ? "timeout" : task.cancelled || signal || code === null ? "killed" : "exited",
        code: task.timedOut ? 124 : Number.isInteger(code) ? code : -1,
        stdout: task.stdout, stderr: task.stderr,
      }
      task.resolve(event)
      // A close after a failed spawn with no PID proves no child ran.
      // Do not suppress that exact terminal, but never invent one for an
      // unconfirmed process-tree termination.
      if (task.terminationUncertain || (task.spawnError && child.pid)) {
        uncertainTermination = true;
        // An observed close is not confirmed process-tree exit.
        Promise.resolve().then(() => onTerminal({...event, action:"uncertain"})).catch(report);
      } else {
        Promise.resolve().then(() => onTerminal(event)).catch(report);
      }
    })
    return new Promise((resolve, reject) => {
      child.once("spawn", () => resolve({ id: shellID, status: "running" }))
      child.once("error", (error) => { task.spawnError = true; reject(error) })
    })
  }

  function dispose() {
    if (disposal) return disposal
    disposed = true
    const active = [...tasks]
    for (const task of active) { task.cancelled = true; terminate(task) }
    let timer;
    disposal = Promise.race([
      Promise.allSettled(active.map((task) => task.closed)).then(() => {
        if (uncertainTermination || active.some(task=>task.terminationUncertain)) throw new Error("Native shell cleanup could not confirm process-tree exit; reservations retained");
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Native shell cleanup incomplete; unresolved reservations retained")), 10000); }),
    ]).finally(() => clearTimeout(timer));
    return disposal
  }
  return Object.freeze({ dispatch, dispose, activeCount: () => tasks.size })
}
