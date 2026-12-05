import { lstat, open, rename, link, rm } from "node:fs/promises"
import { constants } from "node:fs"
import { randomUUID } from "node:crypto"
import { basename, dirname, join } from "node:path"

const MAX_CONFIG_BYTES = 16 * 1024 * 1024
const readFlags = process.platform === "win32" ? constants.O_RDONLY : constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)

function sameSnapshot(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs
}

function changed(target) {
  return new Error(`OpenCode config changed while being inspected: ${target}. Retry the installer after stopping other writers.`)
}

export async function readInstallerConfig(target) {
  // Only a missing initial observation is treated as an absent config.
  const before = await lstat(target)
  if (!before.isFile() || before.size > MAX_CONFIG_BYTES) throw new Error(`OpenCode config is not a bounded regular file: ${target}`)
  let handle
  try {
    handle = await open(target, readFlags)
    if (!sameSnapshot(before, await handle.stat())) throw changed(target)
    const bytes = Buffer.alloc(before.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw changed(target)
      offset += bytesRead
    }
    if (!sameSnapshot(before, await handle.stat()) || !sameSnapshot(before, await lstat(target))) throw changed(target)
    const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)
    return { source, stat: before }
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error?.code)) throw changed(target)
    throw error
  } finally {
    await handle?.close()
  }
}

export async function assertInstallerConfigUnchanged(target, snapshot) {
  let current
  try { current = await readInstallerConfig(target) }
  catch (error) { if (error?.code !== "ENOENT") throw error }
  if (snapshot === undefined ? current !== undefined : !current || !sameSnapshot(snapshot.stat, current.stat) || snapshot.source !== current.source) throw changed(target)
}

export async function writeInstallerConfig(target, updated, snapshot) {
  if (Buffer.byteLength(updated, "utf8") > MAX_CONFIG_BYTES) throw new Error(`Updated OpenCode config exceeds the size limit: ${target}`)
  await assertInstallerConfigUnchanged(target, snapshot)
  const temporary = join(dirname(target), `.${basename(target)}.loop-${randomUUID()}.tmp`)
  let handle, created = false
  try {
    handle = await open(temporary, "wx", 0o600)
    created = true
    await handle.writeFile(updated, "utf8")
    if (snapshot) await handle.chmod(snapshot.stat.mode & 0o777)
    await handle.sync()
    await handle.close()
    handle = undefined
    // Do not overwrite a changed config or replace an unrecognized symlink.
    // This recheck reduces races; it is not an atomic CAS with other editors.
    await assertInstallerConfigUnchanged(target, snapshot)
    if (snapshot) await rename(temporary, target)
    else await link(temporary, target) // exclusive creation; never overwrite a newly created file
  } finally {
    try { await handle?.close() }
    finally { if (created) await rm(temporary, { force: true }).catch(() => undefined) }
  }
}
