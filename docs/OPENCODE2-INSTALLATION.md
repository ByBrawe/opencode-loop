# Native OpenCode 2 installation and CLI migration

On current main, both the installer and the command-cleanup wrapper follow the OpenCode global configuration directory: `OPENCODE_CONFIG_DIR` takes precedence, followed by `XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`. This XDG correction is unreleased; use the intended host's environment and stop competing config writers before installation or removal.

This guide describes Loop 0.6.10 and the unreleased main branch. The current source targets native OpenCode 2 with SDK 2.0.22 or 2.4.4; the newer runtime and experimental Desktop GUI still need real-host verification. The 0.6.10 npm package is not updated by changes to main.

## Install, update, and remove Loop independently

```bash
npx -y @bybrawe/opencode-loop@0.6.10
# Update to the published registry version when intended:
npx -y @bybrawe/opencode-loop@latest
# Remove Loop registration without deleting project Loop history:
npx -y @bybrawe/opencode-loop@latest --uninstall
```

The default installer registers the exact package version in native plural `plugins`. For example, an otherwise empty native config can contain:

```json
{
  "plugins": ["@bybrawe/opencode-loop@0.6.10"]
}
```

This is an example of a single registration, **not a replacement for your existing configuration**. The installer preserves unrelated entries and supported object options. Use `--legacy-v1` explicitly for a V1 installation.

Loop never installs, updates, or removes the Goal package. The old `--with-goals` and `--with-loop-goals` options were removed in 0.6.10; supplying them fails before changing config. `--loop-only` and `--without-loop-goals` remain compatibility aliases. Only known Loop-owned legacy command files are cleaned up; custom files and existing Goal history remain intact.

After changing registration, fully restart the relevant OpenCode host and use actual native user commands:

```text
/loop-help
/loop-doctor
/loop-status
```

A TUI success is not proof of Desktop slash suggestions. The current-main desktop diagnostic reports `loop`, `goalx` and `goal` separately. The built-in `/goal` must never be counted as an installed GoalX extension. For Windows Desktop, compare the **actual connected backend and selected project** with the terminal host using the [read-only diagnostic guide](OPENCODE2-DESKTOP-WINDOWS.md). Do not add shadow Markdown commands as a substitute for native registration.

## Optional Goal workflows

OpenCode 2.2.1+ provides the host's own native `/goal`. No additional package is required for that workflow.

For the separate ByBrawe Goal extension, install/update independently with its own installer:

```bash
npx -y @bybrawe/opencode-goal@1.3.50
```

Its native command is `/goalx` (not the host's `/goal`). Refer to the [Goal installation guide](https://github.com/ByBrawe/opencode-goal/blob/main/docs/OPENCODE2-INSTALLATION.md) for its own configuration and explicit legacy mode.

Use different sessions for autonomous Goal and Loop work. In V2, unfinished/paused Goal ownership can reserve a session; Loop refuses to override that reservation. A temporarily unavailable built-in RPC or partial 2.4+ plugin catalog is not proof that a Goal is absent. Stop/finish the owning workflow and inspect its state before starting another one. The built-in RPC, separately installed Goal shard and cooperative lease have different guarantees; do not assume atomicity with all host workflows.

## Native Loop package installation

The default V2 installer pins `@bybrawe/opencode-loop@<exact-version>` in the
global plural `plugins` configuration. It does not copy
`~/.config/opencode/plugins/opencode-loop/index.js` for normal V2 installs.

This matters because the V2 entrypoint imports `@opencode/plugin`. Published
plugins declare that package as a production dependency, so OpenCode resolves the
entrypoint and SDK from the same installed package. A loose local plugin instead
needs its external dependencies installed in the OpenCode config dependency
project; 0.6.1/0.6.2 did not materialize that dependency and could fail with
`Cannot find package '@opencode/plugin'`.

Updating with 0.6.4 migrates that older loose layout automatically and canonicalizes valid legacy `plugin` registrations into the native plural `plugins` list: the exact
package registration is added and known `plugins/opencode-loop`,
`opencode-loop.ts`, and `opencode-loop.js` copies are removed. User project
Loop state remains untouched.

## Native Loop daemon

The daemon selects `OPENCODE_BIN` (alias `OPENCODE_BINARY`) explicitly, or probes
`opencode` then `opencode2` for a 2.x version. V1 requires `--legacy-v1`. An explicit
binary cannot silently fall back to a different installation.

The native CLI still supports `run` and `session list`. The adapter passes
`--server` consistently to both operations, filters automatic session selection
to the current directory/worktree, rejects malformed session output, and pins
subsequent iterations to the same session. A `--` separator keeps prompt text
from becoming CLI options. No permission auto-approval flags are added.

For an authenticated explicit `--server`, set `OPENCODE_PASSWORD` in the
client environment to that server's password. The pinned V2 CLI uses Basic
username `opencode`; it also honors `OPENCODE_SERVER_PASSWORD` as a legacy
alias. An empty password is not an instruction to disable server authentication.
The daemon inherits these values without adding credentials to command arguments.

A V2 CLI client failure or timeout stops automatic replay. The native server may
still own the admitted execution after its client exits; inspect that session
before restarting the daemon. Legacy retry behavior stays on the explicit V1
path. Pulse-check never dispatches work; unavailable CLI telemetry is reported
and it can fall back to persisted Goal timestamps.

## Verification and release scope

Historical native releases recorded CLI/server registration and packaging checks. Those results apply only to the versions and environments that were actually exercised. They are not evidence that current main or every Windows/macOS/WSL/remote Desktop host works.

GitHub Actions workflows have been removed. Source maintenance does not publish npm packages. See the [platform evidence matrix](OPENCODE2-PLATFORM-MATRIX.md) for gaps and [manual release instructions](../RELEASING.md) for explicit, authorized verification and publication.

## Official references

Read the V2 pages, not the legacy `/docs/plugins` examples. These references
are a migration contract, not proof that every phase in this repository is done.

- [V1 plugin migration](https://opencode.ai/v2/docs/build/plugins/migrate-v1):
  entrypoints, hooks, tools, lifecycle and package exports.
- [V2 plugin API](https://opencode.ai/v2/docs/build/plugins): synchronous,
  replayable transforms; prompt admission; native hooks; events and cleanup.
- [General migration](https://opencode.ai/v2/docs/migrate-v1): keep supported
  configuration and project files; native V2 configuration is optional.
- [Plugin configuration and management](https://opencode.ai/v2/docs/plugins):
  native registrations, CLI plugin management and reload behavior.
- [Pinned 2.0.18 CLI contract](https://github.com/anomalyco/opencode/blob/v2.0.18/packages/cli/src/commands/commands.ts)
  and [session list projection](https://github.com/anomalyco/opencode/blob/v2.0.18/packages/cli/src/commands/handlers/session/list.ts):
  `run`, `session list`, `--server`, and worktree-aware session filtering.

The official guide says V1 and V2 now share the `opencode` command. Do not infer
an API generation from a filename; the daemon probes the selected executable.
Documentation/search caches can show earlier beta examples. Validate API fields
against the exact host tag and a real-host canary before adopting them.

## Native CLI input and location boundaries

OpenCode 2.0.18 `packages/cli/src/run/run.ts` resolves PWD before cwd and reads
non-TTY stdin even when a message is supplied in argv. Native daemon lookup and
run children therefore receive PWD set to the explicit project; native run
stdin is closed, with stdout/stderr still inherited. An open parent input pipe
cannot stall the daemon or silently append unrelated text to its prompt.
Explicit V1 mode retains its inherited stdin behavior. Credentials still travel
only through the environment. The uncertain-failure no-replay rule is unchanged.

Historical regression coverage for these cases must not be extrapolated to newer host versions. No automatic CI run is implied.
