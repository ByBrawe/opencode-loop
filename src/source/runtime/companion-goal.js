import { createHash } from "node:crypto"
import { readLoopShardBytes, assertStatePathSafe } from "../core/state.js"
import path from "node:path"

export async function findDedicatedGoalForSession(directory, sessionID) {
  if (!directory || !sessionID) return undefined;
  const shard=createHash("sha256").update(sessionID).digest("hex").slice(0,32);
  const file=path.join(directory,".opencode","goals",shard+".json");
  try {
    await assertStatePathSafe(directory,file);
    const bytes=await readLoopShardBytes(file,16*1024*1024);
    await assertStatePathSafe(directory,file);
    const goal=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(goal?.schemaVersion!==1||goal.sessionID!==sessionID||typeof goal.id!=="string"||!goal.id.trim()||typeof goal.status!=="string") {
      return {sessionID,id:"unverified",status:"unknown"};
    }
    return goal;
  } catch(error) {
    if(error?.code==="ENOENT")return undefined;
    return {sessionID,id:"unverified",status:"unknown"};
  }
}
export function dedicatedGoalOwnsContinuation(goal) {
  return goal?.status === "active" || goal?.status === "unknown";
}

export function dedicatedGoalSummary(goal) {
  if (!goal) return "not detected"
  const id = String(goal.id || "unknown").slice(0, 12)
  const status = String(goal.status || "unknown")
  return `${status} (${id})`
}
