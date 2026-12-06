"use strict";
// Host-provided SDK and Solid; no local filesystem or cross-plugin import.
const { Plugin, Panel, Command, MenuItem, Style }=require("@opencode/plugin/gui");
const {createEffect,onCleanup}=require("solid-js");
const TITLE="Loop", KIND="loop", CLASS="bybrawe-loop-status";
const STATUS_RPC=Object.freeze({
  "id": "bybrawe-opencode-loop-status",
  "methods": {
    "read": {
      "input": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "sessionID": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          }
        },
        "required": [
          "sessionID"
        ]
      },
      "output": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "schemaVersion": {
            "type": "integer",
            "const": 1
          },
          "sessionID": {
            "type": "string"
          },
          "directory": {
            "type": "string"
          },
          "text": {
            "type": "string",
            "maxLength": 4096
          }
        },
        "required": [
          "schemaVersion",
          "sessionID",
          "directory",
          "text"
        ]
      }
    },
    "dashboard": {
      "input": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "sessionID": {
            "type": "string",
            "minLength": 1,
            "maxLength": 256
          }
        },
        "required": [
          "sessionID"
        ]
      },
      "output": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "schemaVersion": {
            "type": "integer",
            "const": 2
          },
          "sessionID": {
            "type": "string",
            "maxLength": 256
          },
          "directory": {
            "type": "string"
          },
          "text": {
            "type": "string",
            "maxLength": 4096
          },
          "ready": {
            "type": "boolean"
          },
          "token": {
            "type": "string",
            "maxLength": 64
          },
          "metrics": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "label": {
                  "type": "string",
                  "maxLength": 60
                },
                "value": {
                  "type": "string",
                  "maxLength": 120
                }
              },
              "required": [
                "label",
                "value"
              ]
            },
            "maxItems": 10
          },
          "items": {
            "type": "array",
            "items": {
              "type": "object",
              "additionalProperties": false,
              "properties": {
                "id": {
                  "type": "string",
                  "maxLength": 256
                },
                "kind": {
                  "type": "string",
                  "maxLength": 20
                },
                "title": {
                  "type": "string",
                  "maxLength": 500
                },
                "status": {
                  "type": "string",
                  "maxLength": 40
                },
                "detail": {
                  "type": "string",
                  "maxLength": 500
                },
                "meta": {
                  "type": "string",
                  "maxLength": 500
                },
                "current": {
                  "type": "integer",
                  "minimum": 0
                },
                "total": {
                  "type": "integer",
                  "minimum": 0
                },
                "actions": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 20
                  },
                  "maxItems": 6
                }
              },
              "required": [
                "id",
                "kind",
                "title",
                "status",
                "detail",
                "meta",
                "current",
                "total",
                "actions"
              ]
            },
            "maxItems": 80
          }
        },
        "required": [
          "schemaVersion",
          "sessionID",
          "directory",
          "text",
          "ready",
          "token",
          "metrics",
          "items"
        ]
      }
    }
  },
  "events": {"report":{"schema":{"type":"object","additionalProperties":false,"properties":{"sessionID":{"type":"string","minLength":1,"maxLength":256},"text":{"type":"string","maxLength":16384},"reportedAt":{"type":"integer","minimum":0}},"required":["sessionID","text","reportedAt"]}}}
});
const css="\n.bybrawe-loop-status {box-sizing:border-box;height:100%;overflow:auto;padding:14px;color:var(--text-base,inherit);font-size:12px}\n.bybrawe-loop-status *{box-sizing:border-box}.bybrawe-loop-status h2{font-size:16px;margin:0}.bybrawe-loop-status h3{font-size:12px;margin:12px 0 6px}\n.bybrawe-loop-status header,.bybrawe-loop-status .actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.bybrawe-loop-status header{justify-content:space-between}\n.bybrawe-loop-status button,.bybrawe-loop-status input,.bybrawe-loop-status textarea,.bybrawe-loop-status select{font:inherit;color:inherit;background:var(--surface-raised,transparent);border:1px solid var(--border-base,#777);border-radius:6px;padding:7px 9px}\n.bybrawe-loop-status button{cursor:pointer}.bybrawe-loop-status button:disabled{opacity:.45;cursor:default}.bybrawe-loop-status .primary{border-color:var(--text-accent,#6499e8)}.bybrawe-loop-status .danger{border-color:var(--text-error,#c96767)}\n.bybrawe-loop-status .metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:12px 0}\n.bybrawe-loop-status .metric,.bybrawe-loop-status .item,.bybrawe-loop-status form{border:1px solid var(--border-base,#777);border-radius:9px;padding:10px;margin-bottom:7px}\n.bybrawe-loop-status .metric strong{display:block;font-size:17px;overflow-wrap:anywhere;margin-top:4px}.bybrawe-loop-status .sub{opacity:.75;overflow-wrap:anywhere}\n.bybrawe-loop-status .item strong{display:block;margin:5px 0;white-space:pre-wrap;overflow-wrap:anywhere}.bybrawe-loop-status .item p{white-space:pre-wrap;overflow-wrap:anywhere;margin:5px 0}\n.bybrawe-loop-status .pill{display:inline-block;padding:3px 6px;border-radius:5px;border:1px solid var(--border-base,#666);font-size:11px}\n.bybrawe-loop-status .pill[data-state=active],.bybrawe-loop-status .pill[data-state=proven],.bybrawe-loop-status .pill[data-state=completed],.bybrawe-loop-status .pill[data-state=runnable]{color:var(--text-success,#5dba82)}\n.bybrawe-loop-status .pill[data-state=paused],.bybrawe-loop-status .pill[data-state=waiting_user],.bybrawe-loop-status .pill[data-state=in-flight]{color:var(--text-warning,#dca755)}\n.bybrawe-loop-status .pill[data-state=failed],.bybrawe-loop-status .pill[data-state=blocked]{color:var(--text-error,#e66c6c)}\n.bybrawe-loop-status progress{width:100%;height:8px;accent-color:var(--text-accent,#6499e8)}.bybrawe-loop-status textarea{width:100%;min-height:80px;resize:vertical;display:block;margin:6px 0}\n.bybrawe-loop-status form label{display:block;margin:6px 0}.bybrawe-loop-status form input[type=number]{width:85px;margin-left:8px}.bybrawe-loop-status pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;user-select:text}.bybrawe-loop-status details{margin:10px 0}.bybrawe-loop-status summary{cursor:pointer}\n";
function StatusView(ctx,props) {
  const tr=()=>String(ctx.locale?.locale?.()??"").toLowerCase().startsWith("tr");
  const t=(en,tu)=>tr()?tu:en;
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const button=(label,fn,cls)=>{const n=el("button",cls,label);n.type="button";n.addEventListener("click",()=>void fn());return n;};
  const root=el("section",CLASS);
  const header=el("header");const refresh=button(t("Refresh","Yenile"),()=>readStatus());
  header.append(el("h2","",TITLE),refresh);
  const connection=el("p","sub"), metrics=el("div","metrics"), cards=el("div"), formHost=el("div");
  connection.setAttribute("role","status");
  const filters=el("div","actions");filters.hidden=true;
  const search=el("input");search.type="search";search.placeholder=t("Search jobs…","İş ara…");search.setAttribute("aria-label",search.placeholder);search.style.flex="1 1 140px";search.style.minWidth="0";
  const stateFilter=el("select");stateFilter.setAttribute("aria-label",t("Job status","İş durumu"));
  const states={"":t("All statuses","Tüm durumlar"),runnable:t("Runnable","Çalışabilir"),paused:t("Paused","Duraklatıldı"),"in-flight":t("Reserved admission","Kayıtlı iş kabulü"),"waiting-reservation":t("Waiting for reservation","Sahiplik bekliyor"),"waiting-stream":t("Scheduler unavailable","Zamanlayıcı bağlantısı yok"),stopping:t("Stopping","Durduruluyor"),stopped:t("Stopped","Durduruldu")};
  for(const [value,label] of Object.entries(states)){const option=el("option","",label);option.value=value;stateFilter.append(option);}
  const resultCount=el("span","sub");resultCount.setAttribute("role","status");
  filters.append(search,stateFilter,resultCount);
  search.addEventListener("input",()=>renderJobs());stateFilter.addEventListener("change",()=>renderJobs());
  const raw=el("details");raw.append(el("summary","",t("Raw server status","Ham sunucu durumu")));const output=el("pre");raw.append(output);
  const notice=el("p","sub");notice.setAttribute("role","status");
  const footer=el("small","sub",t("Status reads use no model. Confirmed native commands can start work.","Durum sorguları model kullanmaz. Onaylanan native komutlar çalışma başlatabilir."));
  const auto=el("input");auto.type="checkbox";auto.checked=true;
  const autoLabel=el("label","sub");autoLabel.append(auto,document.createTextNode(t(" Auto refresh"," Otomatik yenile")));
  const automation=el("details");
  automation.append(el("summary","",t("Native OpenCode automations","Native OpenCode otomasyonları")));
  const automationHelp=el("p","sub",t("Automations created by this session. Pause/resume uses OpenCode directly and may affect a different target session. No automatic migration from Loop.","Bu oturumun oluşturduğu otomasyonlar. Duraklatma/devam etme doğrudan OpenCode üzerinden yapılır ve başka hedef oturumu etkileyebilir. Loop işleri otomatik dönüştürülmez."));
  const automationStatus=el("p","sub");automationStatus.setAttribute("role","status");
  const automationList=el("div");
  const automationNotice=el("p","sub");automationNotice.setAttribute("role","status");
  const automationRefresh=button(t("Refresh automations","Otomasyonları yenile"),()=>readAutomations());
  const automationForm=el("form");automationForm.hidden=true;
  automationForm.addEventListener("submit",event=>event.preventDefault());
  automationForm.append(el("h3","",t("Create native prompt automation","Native mesaj otomasyonu oluştur")));
  const automationField=(label,tag)=>{
    const wrapper=el("label","",label),input=el(tag);
    input.setAttribute("aria-label",label);wrapper.append(input);automationForm.append(wrapper);return input;
  };
  const automationName=automationField(t("Name","Ad"),"input");automationName.maxLength=100;
  const automationPrompt=automationField(t("Prompt","Mesaj"),"textarea");automationPrompt.maxLength=8000;
  const automationMode=automationField(t("Schedule","Zamanlama"),"select");
  const automationInterval=automationField(t("Delay / interval","Gecikme / aralık"),"select");
  const automationExpiry=automationField(t("Repeating automation expires after","Tekrarlayan otomasyonun sona erme süresi"),"select");
  const addOptions=(select,options)=>{for(const [value,label] of options){const opt=el("option","",label);opt.value=value;select.append(opt);}};
  addOptions(automationMode,[["at",t("Run once","Bir kez çalıştır")],["every",t("Repeat","Tekrarla")]]);
  const intervals=[["5 minutes","5 dakika",5],["15 minutes","15 dakika",15],["30 minutes","30 dakika",30],["1 hour","1 saat",60],["4 hours","4 saat",240]];
  const expiries=[["8 hours","8 saat",480],["1 day","1 gün",1440],["7 days","7 gün",10080]];
  addOptions(automationInterval,intervals.map(([en,tu])=>[en,t(en,tu)]));
  addOptions(automationExpiry,expiries.map(([en,tu])=>[en,t(en,tu)]));
  automationMode.addEventListener("change",automationLock);
  const automationCreate=button(t("Create automation","Otomasyon oluştur"),()=>createAutomation(),"primary");
  automationCreate.dataset.automationControl="1";
  automationForm.append(el("p","sub",t("OpenCode owns these schedules. They may steer this session while Loop or GoalX is working. Use a separate session; creating an automation can incur model costs. Repeating schedules have a mandatory expiry.","Bu zamanlamaları OpenCode yönetir. Loop veya GoalX çalışırken bu oturumu yönlendirebilirler. Ayrı oturum kullan; model maliyeti oluşabilir. Tekrarlayan otomasyonlar zorunlu sona erme süresine sahiptir.")),automationCreate);
  automation.append(automationHelp,automationRefresh,automationStatus,automationList,automationForm,automationNotice);
  automation.addEventListener("toggle",()=>{
    if(automation.open){void readAutomations();}
    else{automationEpoch++;automationReady=false;automationPending?.abort();automationPending=undefined;automationMutation?.abort();automationLock();}
  });
  root.append(header,autoLabel,connection,metrics,filters,cards,formHost,automation,raw,notice,footer);
  let disposed=false,initialized=false,pending,timer,selected,snapshot,actionBusy=false,actionController,automationPending,automationMutation,automationBusy=false,automationEpoch=0,automationReady=false;
  function scope(){
    const session=props.session, location=session?.location, server=session?.server;
    if(!session?.id||session.pending||!session.key||!location?.directory||!server?.connected)return undefined;
    return {key:session.key,id:session.id,client:server.client,directory:location.directory,workspaceID:location.workspaceID};
  }
  const same=(a,b)=>a===b||!!a&&!!b&&a.key===b.key&&a.id===b.id&&a.client===b.client&&a.directory===b.directory&&a.workspaceID===b.workspaceID;
  const current=ref=>!disposed&&!!ref&&same(ref,selected)&&same(ref,scope());
  function stop(){pending?.abort();pending=undefined;actionController?.abort();automationPending?.abort();automationPending=undefined;automationMutation?.abort();automationReady=false;automationEpoch++;if(timer!==undefined)clearInterval(timer);timer=undefined;}
  function rpcOptions(ref,signal){return {signal,location:{directory:ref.directory,...(ref.workspaceID?{workspaceID:ref.workspaceID}:{})}};}
  function valid(data,ref){return data?.sessionID===ref.id&&data.directory===ref.directory&&typeof data.text==="string";}
  async function getDashboard(ref,signal){
    const data=await withRequestSignal(signal,()=>ref.client.rpc(STATUS_RPC).dashboard({sessionID:ref.id},rpcOptions(ref,signal)));
    if(!valid(data,ref)||data.schemaVersion!==2||typeof data.ready!=="boolean"||!Array.isArray(data.metrics)||!Array.isArray(data.items)||typeof data.token!=="string"||(data.ready&&!/^[a-f0-9]{64}$/.test(data.token)))throw Error("Invalid dashboard snapshot");
    return data;
  }
  function automationLock(){
    const busy=disposed||!selected||automationBusy||Boolean(automationPending);
    automationRefresh.disabled=busy;
    automationList.querySelectorAll("[data-automation-control]").forEach(n=>{n.disabled=busy||!automationReady;});
    automationForm.hidden=!automationReady||typeof selected?.client.experimental?.automation?.create!=="function";
    for(const input of [automationName,automationPrompt,automationMode,automationInterval,automationExpiry,automationCreate])input.disabled=busy||!automationReady;
    automationExpiry.disabled=busy||!automationReady||automationMode.value!=="every";
  }
  // Enforce cancellation even if a host ignores the request signal.
  async function withRequestSignal(signal,fn){
    if(signal.aborted)throw Error("Request cancelled or timed out");
    let rejectAbort;
    const aborted=new Promise((_,reject)=>{rejectAbort=()=>reject(Error("Request cancelled or timed out"));});
    signal.addEventListener("abort",rejectAbort,{once:true});
    try{return await Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw Error("Request cancelled or timed out");return fn();}),aborted]);}
    finally{signal.removeEventListener("abort",rejectAbort);}
  }
  async function createAutomation(){
    const ref=scope(),owner=selected,epoch=automationEpoch;
    const api=ref?.client.experimental?.automation;
    const stillCurrent=()=>selected===owner&&current(ref)&&automation.open&&epoch===automationEpoch;
    if(!stillCurrent()||!automationReady||automationBusy||automationPending||typeof api?.create!=="function")return;
    const name=automationName.value.trim(),prompt=automationPrompt.value.trim();
    const mode=automationMode.value,interval=intervals.find(row=>row[0]===automationInterval.value),expiry=expiries.find(row=>row[0]===automationExpiry.value);
    if(!name||name.length>100||!prompt||prompt.length>8000||!interval||!["at","every"].includes(mode)||(mode==="every"&&!expiry)){
      automationNotice.textContent=t("Enter a name, prompt and valid schedule.","Ad, mesaj ve geçerli zamanlama gir.");return;
    }
    const input={sessionID:ref.id,name,trigger:mode==="at"?{type:"at",at:"in "+interval[0]}:{type:"every",every:interval[0]},
      action:{type:"prompt",prompt,to:{session:ref.id}},...(mode==="every"?{expires:"in "+expiry[0]}:{})};
    automationBusy=true;automationLock();automationNotice.textContent="";
    try{
      const ok=await ctx.dialogs.confirm({title:t("Create native automation?","Native otomasyon oluşturulsun mu?"),
        description:name+"\n"+ref.id+"\n"+t(mode==="at"?"Once after ":"Every ",mode==="at"?"Bir kez, gecikme: ":"Aralık: ")+t(interval[0],interval[1])+(mode==="every"?" · "+t("Expires after ","Sona erme: ")+t(expiry[0],expiry[1]):"")+"\n\n"+prompt+"\n\n"+t("This is independent of Loop/GoalX reservations. It can start model work and incur costs. Native automations may remain after session deletion.","Loop/GoalX sahiplik kontrollerinden bağımsızdır. Model çalışması ve maliyet oluşturabilir. Native otomasyonlar oturum silinse bile kalabilir."),
        confirm:t("Create","Oluştur"),danger:true});
      if(!ok||!stillCurrent())return;
      const controller=new AbortController();automationMutation=controller;
      const timeout=setTimeout(()=>controller.abort(),20000);
      try{
        const created=await withRequestSignal(controller.signal,()=>api.create(input,{signal:controller.signal}));
        if(!stillCurrent())return;
        if(!created?.id?.startsWith("aut_")||created.sessionID!==ref.id||created.action?.type!=="prompt"||created.action.to?.session!==ref.id)throw Error("Native automation result not confirmed");
        automationName.value="";automationPrompt.value="";
        automationNotice.textContent=t("Automation created: ","Otomasyon oluşturuldu: ")+created.id;
      }finally{clearTimeout(timeout);if(automationMutation===controller)automationMutation=undefined;}
    }catch(error){
      if(stillCurrent())automationNotice.textContent=t("Creation not confirmed. Inspect the refreshed list before retrying; the host may already have created it. ","Oluşturma doğrulanamadı. Yeniden denemeden önce listeyi incele; sunucu otomasyonu oluşturmuş olabilir. ")+String(error?.message??error);
    }finally{automationReady=false;automationBusy=false;if(!disposed){automationLock();void readAutomations();}}
  }
  const automationIdentity=item=>JSON.stringify([item.id,item.sessionID,item.directory,item.name,item.status,item.trigger,item.action,item.expires]);
  const automationTarget=item=>{
    const target=item.action?.to;
    return target?.session?t("Target session: ","Hedef oturum: ")+target.session:
      target?.subagent?t("New child agent: ","Yeni alt ajan: ")+target.subagent:
      t("Runs under native automation settings.","Native otomasyon ayarlarıyla çalışır.");
  };
  async function changeAutomation(item,method){
    const ref=scope(),owner=selected,epoch=automationEpoch;
    const api=ref?.client.experimental?.automation;
    const expected=method==="pause"?"active":method==="resume"?"paused":undefined;
    const stillCurrent=()=>selected===owner&&current(ref)&&automation.open&&epoch===automationEpoch;
    if(!expected||item.status!==expected||!stillCurrent()||!automationReady||automationBusy||automationPending||item.sessionID!==ref.id||typeof api?.get!=="function"||typeof api?.[method]!=="function")return;
    const identity=automationIdentity(item);
    const label=method==="pause"?t("Pause automation","Otomasyonu duraklat"):t("Resume automation","Otomasyonu sürdür");
    automationBusy=true;automationLock();automationNotice.textContent="";
    try{
      const ok=await ctx.dialogs.confirm({title:label,description:String(item.name||item.id).slice(0,500)+"\n"+automationTarget(item)+"\n\n"+(method==="pause"?t("Prevents future runs. Does not promise to stop work already running.","Gelecek çalışmaları engeller. Başlamış işi durdurmayı garanti etmez."):t("A missed one-shot automation may run immediately. Resuming may start model or shell work and incur costs.","Gecikmiş tek seferlik otomasyon hemen çalışabilir. Devam ettirme model veya shell işlemi başlatabilir ve ücret oluşturabilir.")),confirm:label,danger:method==="resume"});
      if(!ok||!stillCurrent())return;
      const controller=new AbortController();automationMutation=controller;
      const timeout=setTimeout(()=>controller.abort(),20000);
      try{
        const fresh=await withRequestSignal(controller.signal,()=>api.get({automationID:item.id},{signal:controller.signal}));
        if(!stillCurrent()||controller.signal.aborted)return;
        if(!fresh||automationIdentity(fresh)!==identity)throw Error(t("Automation changed; refresh and review.","Otomasyon değişti; yenileyip incele."));
        const result=await withRequestSignal(controller.signal,()=>api[method]({automationID:item.id},{signal:controller.signal}));
        if(!stillCurrent())return;
        if(controller.signal.aborted||result?.id!==item.id||result?.sessionID!==ref.id||result?.status!==(method==="pause"?"paused":"active"))throw Error(t("Operation result not confirmed; inspect the current state.","İşlem sonucu doğrulanamadı; güncel durumu incele."));
        automationNotice.textContent=t("Native automation updated.","Native otomasyon güncellendi.");
      }finally{clearTimeout(timeout);if(automationMutation===controller)automationMutation=undefined;}
    }catch(error){if(stillCurrent())automationNotice.textContent=t("Operation not confirmed: ","İşlem doğrulanamadı: ")+String(error?.message??error);}
    finally{automationBusy=false;if(!disposed){automationLock();void readAutomations();}}
  }
  async function readAutomations(){
    const ref=scope(),owner=selected;
    if(!automation.open||!current(ref)||automationPending||automationBusy)return;
    automationReady=false;automationList.replaceChildren();automationLock();
    const api=ref.client.experimental?.automation;
    if(typeof api?.list!=="function"){
      automationStatus.textContent=t("Native automation API unavailable on this host.","Bu sunucuda native otomasyon API'si yok.");
      return;
    }
    const controller=new AbortController();automationPending=controller;automationLock();
    const timeout=setTimeout(()=>controller.abort(),10000);
    const active=()=>selected===owner&&current(ref)&&automation.open&&automationPending===controller;
    automationStatus.textContent=t("Loading automations…","Otomasyonlar yükleniyor…");
    try{
      const list=await withRequestSignal(controller.signal,()=>api.list({sessionID:ref.id},{signal:controller.signal}));
      if(!active())return;
      if(controller.signal.aborted||!Array.isArray(list))throw Error("Invalid or timed out automation list");
      const rows=list.filter(item=>item?.sessionID===ref.id&&typeof item.id==="string"&&item.id.startsWith("aut_"));
      if(new Set(rows.map(item=>item.id)).size!==rows.length)throw Error("Ambiguous automation identities");
      automationReady=true;
      automationStatus.textContent=rows.length?t("Showing ","Gösterilen ")+Math.min(rows.length,80)+" / "+rows.length:t("No automations created by this session.","Bu oturumun oluşturduğu otomasyon yok.");
      const states={active:t("Active","Aktif"),paused:t("Paused","Duraklatıldı"),done:t("Done","Tamamlandı")};
      const clean=value=>String(value??"").slice(0,500);
      for(const item of rows.slice(0,80)){
        const card=el("article","item");
        const pill=el("span","pill",states[item.status]??clean(item.status));pill.dataset.state=item.status;
        card.append(pill,el("strong","",clean(item.name||item.id)));
        const trigger=item.trigger??{};
        const when=trigger.type==="every"?trigger.every:trigger.type==="at"?trigger.at:trigger.type==="cron"?trigger.cron:trigger.type==="event"?trigger.server+" / "+trigger.event:trigger.type;
        const kind=clean(item.action?.type);
        card.append(el("p","sub",clean(when)+" · "+kind+" · "+t("Runs ","Çalışma ")+clean(item.runCount)));
        if(item.lastOutcome)card.append(el("p","sub",t("Last outcome: ","Son sonuç: ")+clean(item.lastOutcome)));
        const due=item.nextDueAt;
        if(typeof due==="number"||typeof due==="string"){
          const date=new Date(due);
          if(Number.isFinite(date.getTime()))card.append(el("p","sub",t("Next: ","Sonraki: ")+date.toLocaleString()));
        }
        card.append(el("p","sub",automationTarget(item)));
        const method=item.status==="active"?"pause":item.status==="paused"?"resume":undefined;
        if(method&&typeof api.get==="function"&&typeof api[method]==="function"){
          const controls=el("div","actions");
          const btn=button(method==="pause"?t("Pause","Duraklat"):t("Resume","Devam et"),()=>changeAutomation(item,method));
          btn.dataset.automationControl="1";controls.append(btn);card.append(controls);
        }
        automationList.append(card);
      }
    }catch{
      if(active())automationStatus.textContent=t("Native automations unavailable or disabled. Loop jobs are unaffected.","Native otomasyonlar erişilemiyor veya kapalı. Loop işleri etkilenmez.");
    }finally{
      clearTimeout(timeout);
      if(automationPending===controller){automationPending=undefined;automationLock();}
    }
  }
  function schedulerUnavailable(data){return data?.metrics?.some(m=>m.label==="Scheduler"&&m.value==="Unavailable")===true;}
  function lock(){
    refresh.disabled=disposed||!selected||actionBusy;
    root.querySelectorAll("[data-control]").forEach(n=>{n.disabled=actionBusy||!snapshot?.ready||(n.dataset.intent==="create"&&schedulerUnavailable(snapshot));});
  }
  const translations={Scheduler:"Zamanlayıcı",State:"Durum",Requirements:"Gereksinimler",Turns:"Tur",Tokens:"Token",Cost:"Maliyet",Runtime:"Süre",Queued:"Kuyruk",Jobs:"İşler",Runnable:"Çalışabilir",Paused:"Duraklatıldı",Runs:"Çalışma",Failures:"Hata","In flight":"Kayıtlı iş kabulü","Reservations":"Sahiplik kayıtları",Waiting:"Bekleyen",Stopped:"Durdurulan","More requirements":"Diğer gereksinimler","More jobs":"Diğer işler"};
  const actionLabels={pause:["Pause","Duraklat"],resume:["Resume","Devam et"],clear:["Clear goal","Hedefi sil"],next:["Next goal","Sıradaki hedef"],now:["Run now","Şimdi çalıştır"],stop:["Stop","Durdur"],remove:["Remove reviewed record","İncelenen kaydı kaldır"]};
  function control(label,name,args,danger,expected){
    const owner=selected;
    const b=button(label,()=>{if(selected===owner&&current(owner))return execute(label,name,args,danger,expected);},danger?"danger":"");b.dataset.control="1";return b;
  }
  function cardFor(item,data){
    const card=el("article","item"),pill=el("span","pill",states[item.status]??item.status);pill.dataset.state=item.status;
    card.append(pill,el("strong","",item.title));
    if(item.meta)card.append(el("p","sub",item.meta));if(item.detail)card.append(el("p","",item.detail));
    if(item.total>0){const bar=el("progress");bar.max=item.total;bar.value=Math.min(item.total,item.current);bar.setAttribute("aria-label",t("Recorded progress","Kayıtlı ilerleme"));card.append(bar,el("p","sub",item.current+" / "+item.total));}
    const actions=el("div","actions");
    for(const action of item.actions??[]){
      if(!Object.hasOwn(actionLabels,action))continue;
      if(KIND==="goal"&&!["pause","resume","clear"].includes(action))continue;
      if(KIND==="loop"&&!["pause","resume","now","stop"].includes(action))continue;
      if(KIND==="loop"&&!/^[A-Za-z0-9_.-]{1,80}$/.test(item.id))continue;
      const label=t(...actionLabels[action]), name=KIND==="goal"?"goalx":"loop-"+action,args=KIND==="goal"?action:"id:"+item.id;
      actions.append(control(label,name,args,["clear","stop","pause","remove"].includes(action),data));
    }
    if(actions.childNodes.length)card.append(actions);return card;
  }
  function renderJobs(){
    cards.replaceChildren();
    if(!snapshot?.ready)return;
    const jobs=snapshot.items.filter(i=>i.kind==="job");
    const query=search.value.trim().toLocaleLowerCase();
    const visible=jobs.filter(item=>(!stateFilter.value||item.status===stateFilter.value)&&(!query||[item.title,item.id,item.detail,item.meta].some(value=>String(value??"").toLocaleLowerCase().includes(query))));
    const total=Number(snapshot.metrics.find(m=>m.label==="Jobs")?.value);
    resultCount.textContent=visible.length+" / "+jobs.length+(Number.isSafeInteger(total)&&total>jobs.length?" ("+t("total","toplam")+" "+total+")":"");
    for(const item of visible)cards.append(cardFor(item,snapshot));
    if(!visible.length)cards.append(el("p","sub",jobs.length?t("No matching jobs.","Eşleşen iş yok."):t("No Loop jobs.","Loop işi yok.")));
    lock();
  }
  function render(data){
    snapshot=data;metrics.replaceChildren();cards.replaceChildren();filters.hidden=!data?.ready;output.textContent=data?.text??"";
    if(!data?.ready){connection.textContent=t("Detailed status unavailable; controls disabled.","Ayrıntılı durum alınamadı; kontroller kapalı.");lock();return;}
    connection.textContent=schedulerUnavailable(data)?t("Scheduler event stream unavailable; reload OpenCode. Pause and stop remain available.","Zamanlayıcı olay bağlantısı yok; OpenCode’u yeniden yükle. Duraklatma ve durdurma kullanılabilir."):t("Connected · ","Bağlı · ")+new Date().toLocaleTimeString();
    for(const metric of data.metrics.slice(0,10)){
      const box=el("div","metric");box.append(el("span","sub",tr()?translations[metric.label]??metric.label:metric.label),el("strong","",metric.value));metrics.append(box);
    }
    renderJobs();
    if(!formHost.firstChild)buildForm();
    lock();
  }
  function buildForm(){
  const owner=selected;
  const form=el("form");form.addEventListener("submit",e=>e.preventDefault());
  form.append(el("h3","",t("Create Loop","Loop oluştur")));
  const field=(label,tag,type,placeholder)=>{
    const wrapper=el("label","",label),input=el(tag);if(type)input.type=type;if(placeholder)input.placeholder=placeholder;input.setAttribute("aria-label",label);wrapper.append(input);return {wrapper,input};
  };
  const prompt=field(t("Task","Görev"),"textarea",null,t("Describe the task…","Görevi yaz…"));prompt.input.maxLength=8000;
  const name=field(t("Optional job name","İsteğe bağlı iş adı"),"input","text");name.input.maxLength=64;
  const schedule=field(t("Schedule","Zamanlama"),"select"),interval=field(t("Interval","Aralık"),"select");
  for(const [value,label] of [["idle",t("Every idle","Her boşta")],["immediate",t("Repeat, start now","Tekrarla, hemen başla")],["every",t("Repeat, delayed start","Tekrarla, gecikmeli başla")],["after",t("Run once after delay","Gecikme sonrası bir kez")]]){
    const option=el("option","",label);option.value=value;schedule.input.append(option);
  }
  for(const value of ["30s","1m","5m","15m","1h","4h"]){const option=el("option","",value);option.value=value;interval.input.append(option);}
  const number=(label,max,initial="")=>{
    const item=field(label,"input","number");item.input.min="1";item.input.max=String(max);item.input.step="1";item.input.value=initial;return item;
  };
  const runs=number(t("Maximum runs","Azami çalışma"),1000,"5"),failures=number(t("Maximum failures","Azami hata"),1000),runtime=number(t("Maximum runtime (minutes)","Azami süre (dakika)"),100000);
  const progress=field(t("Progress file (optional)","İlerleme dosyası (isteğe bağlı)"),"input","text","TASK.md");
  const checklist=field(t("Stop when checklist is complete","Checklist tamamlanınca dur"),"input","checkbox");
  const verify=field(t("Optional verification command","İsteğe bağlı doğrulama komutu"),"input","text");
  const safe=field(t("Safe command heuristic (not a sandbox)","Güvenli komut filtresi (sandbox değil)"),"input","checkbox");safe.input.checked=true;
  form.append(prompt.wrapper,name.wrapper,schedule.wrapper,interval.wrapper,runs.wrapper);
  const advanced=el("details");advanced.append(el("summary","",t("Stop conditions and limits","Durma koşulları ve sınırlar")),failures.wrapper,runtime.wrapper,progress.wrapper,checklist.wrapper,verify.wrapper,safe.wrapper,
    el("p","sub",t("No verification command is run unless you enter one. A delayed job waits for an idle boundary.","Komut girmezsen doğrulama komutu çalıştırılmaz. Gecikmeli iş boşta kalma sınırını bekler.")));
  form.append(advanced);
  function updateSchedule(){interval.input.disabled=schedule.input.value==="idle";runs.input.disabled=schedule.input.value==="after";}
  schedule.input.addEventListener("change",updateSchedule);updateSchedule();
  const b=button(t("Create Loop","Loop oluştur"),async()=>{
    if(selected!==owner||!current(owner)||!form.isConnected)return;
    try{
      const text=prompt.input.value.trim().replace(/\s+/g," ");
      const jobName=name.input.value.trim(),file=progress.input.value.trim(),command=verify.input.value.trim();
      const unsafeOption=value=>/(^|\s)--\S/.test(value);
      const quoted=value=>{if(/["\r\n]/.test(value)||unsafeOption(value))throw Error(t("Path/command contains unsupported quotes or flags; use the native slash command.","Dosya/komut desteklenmeyen tırnak veya seçenek içeriyor; native slash komutunu kullan."));return '"'+value+'"';};
      if(!text||text.length>8000||unsafeOption(text)||!/^([A-Za-z0-9_-]{1,64})?$/.test(jobName))throw Error(t("Use plain task text and a simple job name.","Düz görev metni ve basit iş adı kullan."));
      const bounded=(item,required=false)=>{const raw=item.input.value.trim();if(!raw&&!required)return undefined;const value=Number(raw);if(!Number.isSafeInteger(value)||value<1||value>Number(item.input.max))throw Error(t("Invalid run or runtime limit.","Geçersiz çalışma veya süre sınırı."));return value;};
      const mode=schedule.input.value,count=mode==="after"?1:bounded(runs,true);
      const when=mode==="idle"?"idle":mode==="immediate"?interval.input.value:mode+" "+interval.input.value;
      const flags=["--prompt","--multi","--no-overlap","--max-runs",String(count)];
      if(jobName)flags.push("--name",jobName);
      if(safe.input.checked)flags.push("--safe");
      const fail=bounded(failures),mins=bounded(runtime);
      if(fail)flags.push("--max-failures",String(fail));
      if(mins)flags.push("--max-runtime",String(mins)+"m");
      if(file)flags.push("--progress-file",quoted(file));
      if(checklist.input.checked){if(!file)throw Error(t("Checklist stopping requires a progress file.","Checklist durdurma için ilerleme dosyası gerekli."));flags.push("--until-checklist-complete");}
      if(command)flags.push("--verify",quoted(command),"--pause-on-verify-fail");
      await execute(t("Create Loop","Loop oluştur"),"loop",when+" "+flags.join(" ")+" "+text,false,snapshot);
    }catch(err){notice.textContent=String(err?.message??err);}
  },"primary");b.dataset.control="1";b.dataset.intent="create";form.append(b);formHost.append(form);
}
  async function execute(label,name,args,danger,expected){
    const ref=scope(), owner=selected;
    const stillCurrent=()=>selected===owner&&current(ref);
    if(actionBusy||!stillCurrent()||!expected?.ready||!snapshot?.ready||snapshot.token!==expected.token)return;
    // Cancel a read started before confirmation; it must not replace the confirmed snapshot.
    pending?.abort();pending=undefined;
    actionBusy=true;lock();
    try{
      const review=name==="loop-stop"?"\n\n"+t("An unresolved admission stays reserved until its terminal event is verified. Stopping does not forcibly interrupt host work.","Belirsiz kabul, bitiş olayı doğrulanana kadar oturumu korur. Durdurma host işini zorla kesmez."):"";
      const ok=await ctx.dialogs.confirm({title:label,description:"/"+name+" "+args+"\n\n"+t("This acts on the selected session. Commands may start model work or run explicitly configured verification commands; Loop commands act on the selected job or create a new one.","İşlem seçili oturumu etkiler. Model veya açıkça girilen doğrulama komutları çalışabilir. Loop komutları seçilen işi etkiler veya yeni iş oluşturur.")+review,confirm:label,danger});
      if(!ok||!stillCurrent())return;
      const controller=new AbortController();actionController=controller;
      const timeout=setTimeout(()=>controller.abort(),20000);
      try{
        const fresh=await getDashboard(ref,controller.signal);
        if(!stillCurrent()||controller.signal.aborted||!fresh.ready||fresh.token!==expected.token)throw Error(t("State changed; refresh and retry.","Durum değişti; yenileyip tekrar dene."));
        const response=await withRequestSignal(controller.signal,()=>{
          if(!stillCurrent())throw Error(t("Session changed; command not sent.","Oturum değişti; komut gönderilmedi."));
          if(["loop","loop-now","loop-resume"].includes(name)&&schedulerUnavailable(fresh))throw Error(t("Scheduler unavailable; reload OpenCode.","Zamanlayıcı bağlantısı yok; OpenCode’u yeniden yükle."));
          return ref.client.session.command({sessionID:ref.id,name,text:args,delivery:"steer"},{signal:controller.signal});
        });
        if(response?.accepted===false||response?.error||response?.data?.accepted===false||response?.data?.error)throw Error(t("Host rejected the command.","Host komutu reddetti."));
        if(controller.signal.aborted)throw Error("Command response not confirmed");
        if(stillCurrent())notice.textContent=t("Command accepted. Check the updated status; execution may still be pending.","Komut kabul edildi. Durumu kontrol et; çalışma henüz bekliyor olabilir.");
      }finally{clearTimeout(timeout);if(actionController===controller)actionController=undefined;}
    }catch(error){if(stillCurrent())notice.textContent=t("Command not confirmed: ","Komut doğrulanamadı: ")+String(error?.message??error);}
    finally{actionBusy=false;if(!disposed){lock();void readStatus();}}
  }
  async function readStatus(){
    if(disposed||pending||actionBusy)return;
    const ref=scope();if(!current(ref))return;
    const controller=new AbortController();pending=controller;const timeout=setTimeout(()=>controller.abort(),8000);
    const isCurrent=()=>current(ref)&&pending===controller;
    try{
      let data;
      try{data=await getDashboard(ref,controller.signal);}
      catch(error){
        if(controller.signal.aborted)throw error;
        const old=await withRequestSignal(controller.signal,()=>ref.client.rpc(STATUS_RPC).read({sessionID:ref.id},rpcOptions(ref,controller.signal)));
        if(!valid(old,ref)||old.schemaVersion!==1)throw error;
        data={ready:false,text:old.text,metrics:[],items:[],token:""};
      }
      if(isCurrent()){
        if(controller.signal.aborted)throw Error("Status request timed out");
        render(data);
      }
    }catch{if(isCurrent()){render(null);connection.textContent=t("Server status unavailable. Check the matching plugin.","Sunucu durumu alınamadı. Eklentiyi kontrol et.");}}
    finally{clearTimeout(timeout);if(pending===controller)pending=undefined;}
  }
  createEffect(()=>{
    const next=scope();if(initialized&&same(next,selected))return;initialized=true;
    stop();selected=next;snapshot=undefined;metrics.replaceChildren();cards.replaceChildren();formHost.replaceChildren();output.textContent="";notice.textContent="";
    filters.hidden=true;search.value="";stateFilter.value="";resultCount.textContent="";
    automationList.replaceChildren();automationStatus.textContent="";automationNotice.textContent="";automationName.value="";automationPrompt.value="";automationMode.value="at";automationInterval.value="5 minutes";automationExpiry.value="8 hours";automationLock();
    if(next&&automation.open)void readAutomations();
    refresh.disabled=!next||actionBusy;connection.textContent=next?t("Loading…","Yükleniyor…"):t("Waiting for a connected session…","Bağlı oturum bekleniyor…");
    if(next){void readStatus();timer=setInterval(()=>{if(auto.checked&&!document.hidden)void readStatus();},10000);}
  });
  const onVisibility=()=>{if(!document.hidden&&auto.checked)void readStatus();};
  document.addEventListener("visibilitychange",onVisibility);
  onCleanup(()=>{disposed=true;stop();document.removeEventListener("visibilitychange",onVisibility);});
  return root;
}
const definition = Plugin.define({ setup(ctx) {
  const tab={id:"status",title:TITLE,closable:"compact",fallback:true};
  const open=()=>{const session=ctx.sessions.current();if(!session){ctx.toast.show({title:TITLE,description:"Open an existing session first.",variant:"info"});return;}ctx.layout.open(ctx.id+":status",session,{tab:"select"});};

  // Reports from native commands are shown only for the mounted server/session.
  createEffect(()=>{
    const session=ctx.sessions.current(),server=session?.server,location=session?.location;
    if(!session?.id||session.pending||!server?.connected||!location?.directory)return;
    const client=server.client,key=session.key,directory=location.directory,workspaceID=location.workspaceID;
    let alive=true,showing=false;const seen=new Set();
    const current=()=>{const s=ctx.sessions.current();return alive&&s?.key===key&&s.server.connected&&s.server.client===client&&s.location?.directory===directory&&s.location?.workspaceID===workspaceID;};
    try{
      const rpc=client.rpc(STATUS_RPC);
      if(typeof rpc.events?.on!=="function")return;
      const stop=rpc.events.on("report",event=>{
        const data=event?.data;
        if(!current()||showing||data?.sessionID!==session.id||event.location?.directory!==directory||
          (event.location?.workspaceID??"")!==(workspaceID??"")||typeof data.text!=="string"||data.text.length>16384||
          typeof data.reportedAt!=="number"||!Number.isFinite(data.reportedAt)||Math.abs(Date.now()-data.reportedAt)>300000||
          typeof event.id!=="string"||seen.has(event.id))return;
        if(seen.size>=128)seen.clear();seen.add(event.id);showing=true;
        try{void Promise.resolve(ctx.dialogs.alert({title:TITLE,description:data.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g,"")})).catch(()=>{}).finally(()=>{showing=false;});}
        catch{showing=false;}
      });
      onCleanup(()=>{alive=false;stop();});
    }catch{/* Keep the dashboard available. */}
  });
  ctx.add(Style,css);
  ctx.add(Panel,{id:"status",region:"side",width:410,list:input=>input.open.includes("status")?[tab]:[],render:props=>StatusView(ctx,props),mobile:{title:TITLE,kind:"menu",order:46}});
  ctx.add(Command,{id:"status.open",title:"Open "+TITLE+" dashboard",group:TITLE,section:"session",featured:true,slash:{name:"loop-panel"},run:open});
  ctx.add(Command,{id:"status.read",title:"Show Loop status",group:TITLE,section:"session",slash:{name:"loop-status",arguments:true},run:open});
  ctx.add(MenuItem,()=>{const session=ctx.sessions.current();return {menu:"session.panel",id:"status.open",title:TITLE,opened:!!session&&ctx.layout.state(ctx.id+":status",session)!=="closed",run:open};});
}});
module.exports={default:definition};
