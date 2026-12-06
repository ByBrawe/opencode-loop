// Shared, implementation-free RPC contract.
//
// Deliberately dependency-free: the server plugin bundle must not pull in
// @opencode/schema (and its effect/zod/ai-sdk graph) just to describe one
// read-only method. The host types this structurally as
// `Rpc.PortableDefinition`, so a plain frozen object satisfies both
// `ctx.rpc.register` on the server and `context.client.rpc` in the TUI, and the
// TUI process never loads Loop's scheduler, filesystem or ownership code.
//
// The reserved-name check mirrors @opencode/schema's Rpc.define so a future
// `rpc.`-prefixed error name still fails here rather than at runtime.
const RESERVED_ERROR_PREFIX = "rpc."

function assertNoReservedErrors(definition) {
  for (const method of Object.values(definition.methods)) {
    for (const name of Object.keys(method?.errors ?? {})) {
      if (name.startsWith(RESERVED_ERROR_PREFIX)) {
        throw new Error(`RPC error names starting with "${RESERVED_ERROR_PREFIX}" are reserved: ${name}`)
      }
    }
  }
}

export const LoopStatusRpc = Object.freeze({
  id: "bybrawe-opencode-loop-status",
  methods: Object.freeze({
    reservation: Object.freeze({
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
          "reserved": {
            "type": "boolean"
          },
          "reason": {
            "type": "string",
            "maxLength": 100
          }
        },
        "required": [
          "schemaVersion",
          "sessionID",
          "directory",
          "reserved",
          "reason"
        ]
      }
    }),
    dashboard: Object.freeze({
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
    }),
    read: Object.freeze({
      input: Object.freeze({
        type: "object",
        additionalProperties: false,
        properties: Object.freeze({ sessionID: Object.freeze({ type: "string", minLength: 1, maxLength: 256 }) }),
        required: Object.freeze(["sessionID"]),
      }),
      output: Object.freeze({
        type: "object",
        additionalProperties: false,
        properties: Object.freeze({
          schemaVersion: Object.freeze({ type: "integer", const: 1 }),
          sessionID: Object.freeze({ type: "string" }),
          directory: Object.freeze({ type: "string" }),
          text: Object.freeze({ type: "string", maxLength: 4096 }),
        }),
        required: Object.freeze(["schemaVersion", "sessionID", "directory", "text"]),
      }),
    }),
  }),
  events: Object.freeze({"report":{"schema":{"type":"object","additionalProperties":false,"properties":{"sessionID":{"type":"string","minLength":1,"maxLength":256},"text":{"type":"string","maxLength":16384},"reportedAt":{"type":"integer","minimum":0}},"required":["sessionID","text","reportedAt"]}}}),
})

assertNoReservedErrors(LoopStatusRpc)
