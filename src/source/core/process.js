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
  try {
    const stat = await fs.stat(filePath)
    if (!stat.isFile() || stat.size > maxBytes) return ""
    return await fs.readFile(filePath, "utf8")
  } catch { return "" }
}

// A noisy command must not allocate an unbounded buffer in the host.
// Preserve complete output up to 16 MiB per stream; a truncated result
// cannot be used as successful verification or a complete Git patch.
async function collectLoopChild(command,args,cwd,timeoutMs,shell) {
  return await new Promise((resolve) => {
    const child = spawn(command,args,{cwd,shell,windowsHide:true});
    const limit=16*1024*1024;
    const stdout=[],stderr=[];
    let outBytes=0,errBytes=0,timedOut=false,outputTruncated=false,spawnError;
    let escalation;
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
      try {child.kill("SIGTERM");} catch {}
      // A direct child may ignore SIGTERM. Escalate, but do not invent
      // a successful/terminal result while waiting for its close event.
      escalation=setTimeout(()=>{try{child.kill("SIGKILL");}catch{}},2000);
    },timeout);
    child.stdout?.on("data",data=>{outBytes=capture(stdout,data,outBytes);});
    child.stderr?.on("data",data=>{errBytes=capture(stderr,data,errBytes);});
    child.on("error",error=>{spawnError=String(error);});
    child.once("close",code=>{
      clearTimeout(timer);clearTimeout(escalation);
      const diagnostics=[Buffer.concat(stderr).toString("utf8"),spawnError,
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
