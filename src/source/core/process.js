import { promises as fs } from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { stateDir, ensureStateDir } from "./state.js"

export async function appendLoopLog(directory, line, extra = {}) {
  try {
    await ensureStateDir(directory)
    await fs.appendFile(path.join(stateDir(directory), "loop.log"), JSON.stringify({ time: new Date().toISOString(), line, ...extra }) + "\n")
  } catch {}
}

export async function readSmallTextFile(filePath, maxBytes = 120_000) {
  if(!Number.isSafeInteger(maxBytes)||maxBytes<0) return "";
  let handle;
  try {
    const info=await fs.stat(filePath);
    if(!info.isFile()||info.size>maxBytes)return "";
    handle=await fs.open(filePath,"r");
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

export // A long-running Loop log is not an empty log once it exceeds the read limit.
// Read a fixed tail window, discard incomplete JSONL records and cap the
// display separately so a diagnostic cannot inject megabytes into a session.
async function readLoopLogTail(filePath, lineLimit=60, filter=()=>true) {
  let handle;
  try {
    const before=await fs.lstat(filePath);
    if (!before.isFile() || before.isSymbolicLink()) return "Loop log unavailable: not a regular file.";
    handle=await fs.open(filePath,"r");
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
      killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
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
    const child = spawn(command,args,{cwd,shell,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});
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

export async function runProcess(command,args,cwd,timeoutMs=60000) {
  return collectLoopChild(command,args,cwd,timeoutMs,false);
}
export async function runShellCommand(command,cwd,timeoutMs=120000) {
  return collectLoopChild(command,[],cwd,timeoutMs,true);
}

export async function notifyJob(directory, job, reason) {
  if (!job.notifyCommand) return
  const command = String(job.notifyCommand).replace(/\{reason\}/g, String(reason || "")).replace(/\{job\}/g, String(job.name || job.id || ""))
  await runShellCommand(command, directory, 60_000)
}
