import { spawnSync } from "node:child_process"
import { linkSync, lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

// This is a source archive of a committed checkout, not an npm release.
// Never archive the caller's current directory, untracked files or secrets.
const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)))

function git(args, capture = true) {
  const result = spawnSync("git", args, {
    cwd: root, windowsHide: true,
    ...(capture ? { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] } : { stdio: "inherit" }),
  })
  if (result.error) throw result.error
  if (result.signal || result.status !== 0) {
    throw new Error(`git ${args[0]} failed (${result.signal || (result.status ?? "unknown")})${capture && result.stderr ? `: ${result.stderr.trim()}` : ""}`)
  }
  return capture ? result.stdout.trim() : ""
}

let temporary
try {
  const top = realpathSync(git(["rev-parse", "--show-toplevel"]))
  if (relative(root, top) !== "") throw new Error("Run pack:zip from a standalone Loop repository checkout")
  const commit = git(["rev-parse", "--verify", "HEAD^{commit}"])
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error("Invalid archive commit")
  const pkg = JSON.parse(git(["show", `${commit}:package.json`]))
  if (typeof pkg.name !== "string" || !/^(?:@[a-z0-9_-]+\/)?[a-z0-9_-]+$/i.test(pkg.name) ||
      typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(pkg.version)) {
    throw new Error("Invalid committed package name or version")
  }
  const name = `${pkg.name.replace(/^@/, "").replace("/", "-")}-v${pkg.version}.zip`
  const output = join(root, name)
  temporary = mkdtempSync(join(root, ".loop-archive-"))
  const archive = join(temporary, "source.zip")
  git(["archive", "--format=zip", `--output=${archive}`, commit], false)
  const info = lstatSync(archive)
  if (!info.isFile() || info.size === 0) throw new Error("Git did not produce a nonempty source archive")
  // Publish exclusively; a failed archive never truncates an existing ZIP.
  linkSync(archive, output)
  console.log(`Created ${output} from commit ${commit}`)
} catch (error) {
  console.error(`Source archive failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true })
}
