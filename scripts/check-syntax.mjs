import { spawnSync } from "node:child_process"
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { isAbsolute, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)))
const extension = /\.(?:js|mjs|cjs)$/

function collectFiles() {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  if (!Array.isArray(manifest.files) || !manifest.files.length) throw new Error("Missing explicit package files allowlist")
  const found = new Set()
  function visit(name) {
    const absolute = join(root, name)
    const info = lstatSync(absolute)
    const actual = relative(root, realpathSync(absolute))
    if (info.isSymbolicLink() || actual === ".." || actual.startsWith(".." + sep) || isAbsolute(actual)) {
      throw new Error(`Refusing linked or outside-package path: ${name}`)
    }
    if (info.isDirectory()) {
      for (const child of readdirSync(absolute)) visit(`${name}/${child}`)
    } else if (info.isFile() && extension.test(name)) found.add(name)
  }
  // Loop uses literal paths, not npm glob patterns. Fail explicitly if the
  // manifest changes to a form this manual checker does not understand.
  for (const entry of manifest.files) {
    if (typeof entry !== "string" || /[\\:*?\[\]{}!]/.test(entry) ||
        entry.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error(`Unsupported package files entry: ${JSON.stringify(entry)}`)
    }
    visit(entry)
  }
  if (!found.size) throw new Error("No JavaScript files selected for syntax checking")
  return [...found].sort()
}

try {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== "--list")) throw new Error("Usage: node scripts/check-syntax.mjs [--list]")
  const files = collectFiles()
  if (args[0] === "--list") {
    console.log(files.join("\n"))
  } else {
    let failures = 0
    for (const file of files) {
      const result = spawnSync(process.execPath, ["--check", join(root, file)], { cwd: root, windowsHide: true, stdio: "inherit" })
      if (result.error || result.signal || result.status !== 0) {
        failures++
        console.error(`Syntax check failed: ${file}${result.error ? ` (${result.error.message})` : result.signal ? ` (${result.signal})` : ""}`)
      }
    }
    console.log(`Syntax checks: ${files.length - failures}/${files.length} passed (no runtime tests).`)
    if (failures) process.exitCode = 1
  }
} catch (error) {
  console.error(`Package syntax check failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
