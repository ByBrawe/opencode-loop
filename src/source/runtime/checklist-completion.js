import { promises as fs } from "node:fs"
import { readLoopShardBytes } from "../core/state.js"
import path from "node:path"
import { createHash } from "node:crypto"

const MAX_CHECKLIST_BYTES = 256_000
const EXCLUDED_PROJECT_DIRS = new Set([".opencode", ".git", "node_modules"])

function unavailable(reason) {
  return { status: "unavailable", reason, total: 0, pending: 0 }
}

export function summarizeTaskChecklist(markdown) {
  let total = 0
  let pending = 0
  let fence = null
  let comment = false

  for (const original of String(markdown || "").replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    // Fenced content is literal: HTML comments inside examples cannot affect
    // subsequent project tasks. Quoted examples likewise have no comment state.
    const raw = original.trimStart()
    const rawMarker = raw.match(/^(\x60{3,}|~{3,})(.*)$/)
    const rawFence = original.length - raw.length <= 3 && rawMarker
    if (fence) {
      if (rawFence && rawFence[1][0] === fence.marker && rawFence[1].length >= fence.length && !rawFence[2].trim()) fence = null
      continue
    }
    if (!comment) {
      if (/^\s*>/.test(original)) continue
      if (rawFence) {
        fence = { marker: rawFence[1][0], length: rawFence[1].length }
        continue
      }
    }
    // Only project tasks count, never examples in HTML comments.
    let line = ""
    let offset = 0
    while (offset < original.length) {
      if (comment) {
        const end = original.indexOf("-->", offset)
        if (end < 0) break
        comment = false
        offset = end + 3
      } else {
        const start = original.indexOf("<!--", offset)
        if (start < 0) {
          line += original.slice(offset)
          break
        }
        line += original.slice(offset, start)
        comment = true
        offset = start + 4
      }
    }

    const trimmed = line.trimStart()
    const indentation = line.length - trimmed.length
    const marker = trimmed.charAt(0)
    let markerSize = 0
    if (marker === "~" || marker.charCodeAt(0) === 96) {
      while (trimmed.charAt(markerSize) === marker) markerSize++
    }
    if (indentation <= 3 && markerSize >= 3) {
      fence = { marker, length: markerSize }
      continue
    }
    // A quoted example must not be mistaken for an actionable checkbox.
    if (/^\s*>/.test(line)) continue
    const match = line.match(/^\s{0,24}(?:[-+*]|[0-9]{1,9}[.)])\s+\[([ xX])\](?:\s|$)/)
    if (!match) continue
    total++
    if (match[1] === " ") pending++
  }

  // An incomplete block may hide unchecked tasks. Never claim completion
  // while its boundaries are unresolved.
  if (comment || fence) return { status: "unavailable", reason: "unclosed-markdown-block", total, pending }
  return { status: total === 0 ? "unavailable" : pending === 0 ? "complete" : "pending",
    reason: total === 0 ? "no-task-checkboxes" : "",
    total, pending }
}

export async function inspectTaskChecklist(directory, progressFile) {
  const name = String(progressFile || "").trim()
  if (!name || name.includes("\u0000")) return unavailable("missing-progress-file")
  if (path.isAbsolute(name) || path.win32.isAbsolute(name)) return unavailable("absolute-path")
  const root = path.resolve(directory)
  const target = path.resolve(root, name)
  const relative = path.relative(root, target)
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    return unavailable("outside-project")
  }
  const parts = relative.split(path.sep)
  if (parts.some((part) => EXCLUDED_PROJECT_DIRS.has(part.toLowerCase()))) return unavailable("control-plane-path")

  try {
    // Check every component before and after the bounded byte snapshot.
    const observe=async()=>{
      const rootInfo=await fs.lstat(root);
      if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw new Error("unsafe-project-root");
      const entries=[rootInfo];
      let current=root;
      for(const [index,part] of parts.entries()){
        current=path.join(current,part);
        const info=await fs.lstat(current);
        if(info.isSymbolicLink())throw new Error("symlink-path");
        if(index<parts.length-1&&!info.isDirectory())throw new Error("invalid-parent");
        if(index===parts.length-1){
          if(!info.isFile())throw new Error("not-regular-file");
          if(info.size>MAX_CHECKLIST_BYTES)throw new Error("file-too-large");
        }
        entries.push(info);
      }
      return entries;
    };
    const before=await observe();
    const bytes=await readLoopShardBytes(target,MAX_CHECKLIST_BYTES);
    const after=await observe();
    if(before.length!==after.length||before.some((info,index)=>{
      const next=after[index];
      return !next||info.dev!==next.dev||info.ino!==next.ino||
        (index===before.length-1&&(info.size!==next.size||info.mtimeMs!==next.mtimeMs||info.ctimeMs!==next.ctimeMs||bytes.length!==next.size));
    }))return unavailable("file-changed-during-read");
    let content;
    try{content=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);}
    catch{return unavailable("invalid-utf8");}
    return {...summarizeTaskChecklist(content),digest:createHash("sha256").update(bytes).digest("hex")};
  } catch (error) {
    return unavailable(["unsafe-project-root","symlink-path","invalid-parent","not-regular-file","file-too-large"].includes(error?.message)?error.message:error?.code==="ENOENT"?"file-missing":error?.code==="ELOOP"?"symlink-path":"file-unreadable")
  }
}
