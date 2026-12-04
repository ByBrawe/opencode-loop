import path from "node:path"
import { createHash as dashboardHash } from "node:crypto"
import { jobRunnable, scheduleDescription, scheduleState } from "../runtime/schedule-policy.js"
import { peekState } from "../core/state.js"
import { LoopStatusRpc } from "../status-rpc.js"
import { formatLoopSidebar } from "../tui/format.js"

const unavailable = () => new Error("Loop status is unavailable for this session location.")
const record = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined)
// Panel text crosses a process boundary into a TUI renderer; strip C0/C1
// control characters so a persisted action string can never corrupt the frame.
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

// Presentation only. This handler never dispatches work, never mutates Loop
// state and never takes continuation ownership of the session it reports.
function createHashForDashboard(value) { return dashboardHash("sha256").update(value).digest("hex"); }
function loopSnapshot(state,now) {
  const clean=(v,n=500)=>String(v??"").replace(/[\u0000-\u001f\u007f-\u009f]/g," ").trim().slice(0,n);
  const n=v=>Math.max(0,Math.min(Number.MAX_SAFE_INTEGER,Math.floor(Number(v)||0)));
  const jobs=state.jobs.filter(j=>j&&typeof j==="object");
  const counts=new Map();
  for(const j of jobs)counts.set(j.id,(counts.get(j.id)||0)+1);
  const reserved=jobs.some(j=>j.v2Run);
  const metrics=[{label:"Jobs",value:String(jobs.length)},{label:"Runnable",value:String(reserved?0:jobs.filter(jobRunnable).length)},{label:"Paused",value:String(jobs.filter(j=>j.paused).length)},{label:"Reservations",value:String(jobs.filter(j=>j.v2Run).length)},{label:"Runs",value:String(jobs.reduce((a,j)=>a+n(j.runCount),0))},{label:"Failures",value:String(jobs.reduce((a,j)=>a+n(j.failureCount),0))}];
  if(jobs.length>80)metrics.push({label:"More jobs",value:String(jobs.length-80)});
  const items=jobs.slice(0,80).map(j=>{
    const id=clean(j.id,256), valid=/^[A-Za-z0-9_.-]{1,80}$/.test(id)&&id===j.id&&counts.get(j.id)===1;
    const status=j.stopRequested&&j.v2Run?"stopping":j.v2Run?"in-flight":j.paused?"paused":jobRunnable(j)?(reserved?"waiting-reservation":"runnable"):"stopped";
    const actions=valid?(j.stopRequested&&j.v2Run?[]:["stop"]):[];
    if(valid&&!j.v2Run&&j.enabled!==false){
      if(j.paused)actions.unshift("resume");else if(jobRunnable(j)){actions.unshift("pause");if(!reserved)actions.unshift("now");}
    }else if(valid&&j.v2Run&&!j.paused&&!j.stopRequested)actions.unshift("pause");
    const kind=clean(j.kind||"prompt",20);
    return {id,kind:"job",title:clean(j.name||id),status,detail:clean(j.pauseReason||j.lastFailureReason||(kind==="prompt"?j.action:"")||""),meta:clean(kind+" · "+scheduleDescription(j)+" · "+scheduleState(j,now)+" · runs "+n(j.runCount)+" · failures "+n(j.failureCount)+(j.v2Run?" · persisted reservation: "+j.v2Run.status+(j.stopRequested?" · awaiting verified terminal event":""):reserved?" · session reserved":"")),current:n(j.runCount),total:n(j.maxRuns),actions};
  });
  // Token only represents the state relevant to selection/commands, not the ticking due countdown.
  const token=createHashForDashboard(JSON.stringify(jobs.map(j=>[j.id,j.name,j.enabled,j.paused,j.runCount,j.v2Run?.id,j.v2Run?.status,j.stopRequested,j.maxRuns,j.lastRunAt,j.action,j.kind,j.intervalMs])));
  return {ready:true,token,metrics,items};
}
export async function registerLoopStatusRpc(ctx, liveAdmission = () => false) {
  // Historical prototype hosts remain usable for lifecycle tests; their
  // missing RPC is not emulated by client-local filesystem reads.
  if (typeof ctx?.rpc?.register !== "function") return async () => {}

  const directory = ctx?.location?.directory
  if (!directory || !path.isAbsolute(directory) || typeof ctx?.session?.get !== "function") throw unavailable()

  let closed = false
  let disposal

  const resolve = async (input, context) => {
      const request = record(input)
      const sessionID = request?.sessionID
      if (
        !request ||
        Object.keys(request).some((key) => key !== "sessionID") ||
        typeof sessionID !== "string" ||
        !sessionID ||
        sessionID.length > 256
      ) {
        throw unavailable()
      }
      if (closed || context?.signal?.aborted) throw unavailable()

      const session = record(await ctx.session.get({ sessionID }))
      if (closed || context?.signal?.aborted || session?.id !== sessionID) throw unavailable()

      // Only this server instance reports on a session it actually owns.
      const location = record(session?.location)
      const actual = location?.directory
      if (
        typeof actual !== "string" ||
        !path.isAbsolute(actual) ||
        path.relative(path.resolve(directory), path.resolve(actual)) !== ""
      ) {
        throw unavailable()
      }
      if ((location?.workspaceID ?? "") !== (ctx?.location?.workspaceID ?? "")) throw unavailable()

      return { sessionID, actual };
  };
  const registration = await ctx.rpc.register(LoopStatusRpc, {
    read: async (input, context) => {
      const {sessionID,actual}=await resolve(input,context);
      let text
      try {
        const state = await peekState(actual, sessionID)
        if (closed || context?.signal?.aborted) throw unavailable()
        text = formatLoopSidebar(state, Date.now())
      } catch (error) {
        if (error?.message === unavailable().message) throw error
        text = "OpenCode Loop\n! Loop storage unavailable"
      }
      text = text.replace(CONTROL_CHARS, "").slice(0, 4096)
      return { schemaVersion: 1, sessionID, directory: actual, text }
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
        reserved=Boolean(live||state.jobs.some(job=>job?.v2Run));
        reason=live?"live-loop-admission":reserved?"persisted-loop-admission":"none";
      } catch {}
      if(closed||context?.signal?.aborted)throw unavailable();
      return {schemaVersion:1,sessionID,directory:actual,reserved,reason};
    },
    dashboard: async (input, context) => {
      const {sessionID,actual}=await resolve(input,context);
      let snapshot, text;
      try {
        const state=await peekState(actual,sessionID);
        snapshot=loopSnapshot(state,Date.now());
        text=formatLoopSidebar(state,Date.now());
      }catch{snapshot={ready:false,token:"",metrics:[],items:[]};text="Loop storage unavailable";}
      if(closed||context?.signal?.aborted)throw unavailable();
      return {schemaVersion:2,sessionID,directory:actual,text:text.replace(CONTROL_CHARS,"").slice(0,4096),...snapshot};
    },
  })

  return () => {
    if (disposal) return disposal
    closed = true
    disposal = Promise.resolve().then(async () => {
      await registration.dispose()
    })
    return disposal
  }
}
