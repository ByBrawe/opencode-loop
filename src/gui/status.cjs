// Read-only OpenCode 2.4.4 Desktop/Web GUI entry.
// The host provides its own plugin SDK and Solid runtime. No local filesystem,
// command execution, prompt admission, or cross-plugin imports.
"use strict";
const { Plugin, Panel, Command, MenuItem, Style } = require("@opencode/plugin/gui");
const { createEffect, onCleanup } = require("solid-js");

const TITLE = "Loop";
const CLASS = "bybrawe-loop-status";
const STATUS_RPC = Object.freeze({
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
    }
  },
  "events": {}
});
const css = `
.${CLASS} { box-sizing:border-box; display:flex; flex-direction:column; gap:12px; height:100%; min-height:0; padding:14px; color:var(--text-base,inherit); }
.${CLASS} header { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.${CLASS} h2 { margin:0; font-size:14px; font-weight:600; }
.${CLASS} button { font:inherit; cursor:pointer; padding:5px 10px; border:1px solid var(--border-base,#666); border-radius:6px; background:transparent; color:inherit; }
.${CLASS} pre { flex:1; min-height:0; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; margin:0; line-height:1.65; font-size:12px; user-select:text; }
.${CLASS} small { opacity:.7; }
`;

function StatusView(ctx, props) {
  const root = document.createElement("section");
  root.className = CLASS;
  const header = document.createElement("header");
  const heading = document.createElement("h2");
  heading.textContent = TITLE;
  const refresh = document.createElement("button");
  refresh.type = "button";
  refresh.textContent = "Refresh";
  header.append(heading, refresh);
  const output = document.createElement("pre");
  output.setAttribute("role", "status");
  output.setAttribute("aria-live", "polite");
  const note = document.createElement("small");
  note.textContent = "Read-only status from the session's OpenCode server. No model calls.";
  root.append(header, output, note);

  let disposed = false;
  let pending;
  let timer;
  let selected;
  function scope() {
    const session = props.session;
    const location = session?.location;
    const server = session?.server;
    if (!session?.id || session.pending || !session.key || !location?.directory || !server?.connected) return undefined;
    return {
      key: session.key, id: session.id, client: server.client,
      directory: location.directory, workspaceID: location.workspaceID,
    };
  }
  function same(a, b) {
    return !!a && !!b && a.key === b.key && a.id === b.id && a.client === b.client &&
      a.directory === b.directory && a.workspaceID === b.workspaceID;
  }
  function stop() {
    pending?.abort();
    pending = undefined;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  async function read() {
    if (disposed || pending) return;
    const ref = scope();
    if (!same(ref, selected)) return;
    if (typeof ref.client?.rpc !== "function") {
      output.textContent = "This OpenCode server does not expose the status RPC.";
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    const valid = () => !disposed && pending === controller && same(ref, scope()) && same(ref, selected);
    try {
      const result = await ref.client.rpc(STATUS_RPC).read(
        { sessionID: ref.id },
        { signal: controller.signal, location: { directory: ref.directory, ...(ref.workspaceID ? { workspaceID: ref.workspaceID } : {}) } }
      );
      if (!valid() || controller.signal.aborted) return;
      if (result?.schemaVersion !== 1 || result.sessionID !== ref.id ||
          result.directory !== ref.directory || typeof result.text !== "string") {
        output.textContent = "Status response did not match the selected session location.";
        return;
      }
      output.textContent = result.text.slice(0, 4096);
    } catch {
      if (valid()) output.textContent = controller.signal.aborted
        ? "Status request timed out. Refresh to retry."
        : TITLE + " server status unavailable. Check that the matching server plugin is installed and active.";
    } finally {
      clearTimeout(timeout);
      if (pending === controller) pending = undefined;
    }
  }
  refresh.addEventListener("click", () => { void read(); });
  createEffect(() => {
    const next = scope();
    if (same(next, selected)) return;
    stop();
    selected = next;
    if (!next) {
      output.textContent = "Waiting for a connected session and its workspace location.";
      refresh.disabled = true;
      return;
    }
    refresh.disabled = false;
    output.textContent = "Loading server status...";
    void read();
    timer = setInterval(() => { void read(); }, 10000);
  });
  onCleanup(() => { disposed = true; stop(); });
  return root;
}

const definition = Plugin.define({
  setup(ctx) {
    const tab = { id: "status", title: TITLE, closable: "compact", fallback: true };
    const open = () => {
      const session = ctx.sessions.current();
      if (!session) {
        ctx.toast.show({ title: TITLE, description: "Open an existing session first.", variant: "info" });
        return;
      }
      ctx.layout.open(`${ctx.id}:status`, session, { tab: "select" });
    };
    ctx.add(Style, css);
    ctx.add(Panel, {
      id: "status", region: "side", width: 340,
      list: (input) => input.open.includes("status") ? [tab] : [],
      render: (props) => StatusView(ctx, props),
      mobile: { title: TITLE, kind: "menu", order: 46 },
    });
    ctx.add(Command, {
      id: "status.open", title: "Open " + TITLE + " status",
      group: TITLE, section: "session", featured: true,
      slash: { name: "loop-panel" }, run: open,
    });
    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current();
      return { menu: "session.panel", id: "status.open", title: TITLE,
        opened: !!session && ctx.layout.state(`${ctx.id}:status`, session) !== "closed", run: open };
    });
  },
});

module.exports = { default: definition };
