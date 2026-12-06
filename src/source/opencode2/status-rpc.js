import path from "node:path"
import { createHash as dashboardHash } from "node:crypto"
import { jobRunnable, scheduleDescription, scheduleState } from "../runtime/schedule-policy.js"
import { peekState } from "../core/state.js"
import { LoopStatusRpc } from "../status-rpc.js"
import { formatLoopSidebar, describeScheduleState, sidebarJobState, describeLastFinalization } from "../tui/format.js"
import { readNativeSessionWithin } from "./session-location.js"

const unavailable = () => new Error("Loop status is unavailable for this session location.")
const record = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : undefined)
// Panel text crosses a process boundary into a TUI renderer; strip C0/C1
// control characters so a persisted action string can never corrupt the frame.
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

// Presentation only. This handler never dispatches work, never mutates Loop
// state and never takes continuation ownership of the session it reports.
function createHashForDashboard(value) { return dashboardHash("sha256").update(value).digest("hex"); }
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
export async function registerLoopStatusRpc(ctx, liveAdmission = () => false, streamAvailable = () => true) {
  // Historical prototype hosts remain usable for lifecycle tests; their
  // missing RPC is not emulated by client-local filesystem reads.
  if (typeof ctx?.rpc?.register !== "function") return async () => {}

  const directory = ctx?.location?.directory
  if (!directory || !path.isAbsolute(directory) || typeof ctx?.session?.get !== "function") throw unavailable()

  let closed = false;
  const lifetime = new AbortController();
  let disposal;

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

      let session;
      try {
        session = record(await readNativeSessionWithin(input=>ctx.session.get(input),sessionID,[context?.signal,lifetime.signal]));
      } catch { throw unavailable(); }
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
        const before=Boolean(liveAdmission(sessionID));
        const state = await peekState(actual, sessionID)
        if (closed || context?.signal?.aborted) throw unavailable()
        text = formatLoopSidebar(state, Date.now(), {liveReserved:before||Boolean(liveAdmission(sessionID)),streamAvailable:Boolean(streamAvailable())})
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
        reserved=Boolean(live||validatedLoopJobs(state).some(job=>job.v2Run));
        reason=live?"live-loop-admission":reserved?"persisted-loop-admission":"none";
      } catch {}
      if(closed||context?.signal?.aborted)throw unavailable();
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
      if(closed||context?.signal?.aborted)throw unavailable();
      return {schemaVersion:2,sessionID,directory:actual,text:text.replace(CONTROL_CHARS,"").slice(0,4096),...snapshot};
    },
  })

  const disposeStatus = () => {
    if (disposal) return disposal;
    closed = true;
    lifetime.abort();
    disposal = Promise.resolve().then(async () => { await registration.dispose(); });
    return disposal;
  };
  disposeStatus.report = async ({sessionID,text}) => {
    if(closed || typeof registration.events?.emit !== "function") throw unavailable();
    await resolve({sessionID},{});
    if(closed || lifetime.signal.aborted) throw unavailable();
    const safe=String(text).replace(CONTROL_CHARS,"");
    const bounded=safe.length>16384?safe.slice(0,16350)+"\n[Report truncated]":safe;
    await registration.events.emit("report",{sessionID,text:bounded,reportedAt:Date.now()});
  };
  return disposeStatus;
}
