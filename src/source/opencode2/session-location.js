import path from 'node:path'

// The plugin location is not evidence about an arbitrary session.
// Resolve through the host before using the instance's local files.
// Bound the wait, not the host operation: a non-cooperative server may
// still answer later, but that response cannot authorize this attempt.
export async function readNativeSessionWithin(getSession, sessionID, signals = []) {
  if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
  let timer;
  let rejectWait;
  const cancelled = new Promise((_,reject)=>{
    rejectWait=reject;
    timer=setTimeout(()=>reject(new Error("Session lookup timed out")),5000);
  });
  const abort=()=>rejectWait(new Error("Session lookup cancelled"));
  for (const signal of signals) signal?.addEventListener("abort",abort,{once:true});
  try {
    const session=await Promise.race([cancelled,Promise.resolve().then(()=>{
      if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
      return getSession({sessionID});
    })]);
    if (signals.some(signal=>signal?.aborted)) throw new Error("Session lookup cancelled");
    return session;
  } finally {
    clearTimeout(timer);
    for (const signal of signals) signal?.removeEventListener("abort",abort);
  }
}

export function createNativeSessionLocationGuard({ directory, workspaceID, getSession, signals = [] }) {
  const expected = path.resolve(directory)
  return async (sessionID) => {
    if (typeof sessionID !== 'string' || !sessionID || typeof getSession !== 'function') return false
    try {
      const session = await readNativeSessionWithin(getSession, sessionID, signals)
      if (session?.id !== sessionID || typeof session.location?.directory !== 'string' || !path.isAbsolute(session.location.directory)) return false
      if (path.relative(expected, path.resolve(session.location.directory)) !== '') return false
      return (session.location.workspaceID ?? '') === (workspaceID ?? '')
    } catch { return false }
  }
}
