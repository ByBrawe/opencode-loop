// Regression coverage for the stale-admission recovery path.
//
// Scenario: a Loop agent was admitted and its prompt delivered, then the host
// process that owned the run died before the terminal event was observed. The
// completion was emitted on the dead host's event stream and is lost across a
// restart, so the scheduler can never see it. The persisted reservation must be
// recognised as stale and released — but ONLY when the owner is definitively
// gone. A live owner, a foreign host, or an ambiguous receipt must never be
// released.
import assert from "node:assert/strict"
import {
  isLocalReservationOwner,
  isReservationOwnerGone,
  isStaleDeliveredAdmission,
} from "../src/source/opencode2/native-runtime.js"

const HOST = "test-host"
const PID = 4242
const RUN_ID = "msg_loop_" + "a".repeat(32)

// A delivered admission owned by a now-dead local process: the exact shape the
// stuck scheduler leaves behind when a terminal event is missed across restart.
function staleRun(overrides = {}) {
  return {
    id: RUN_ID,
    kind: "prompt",
    status: "admitted",
    phase: "admitting",
    inboxID: RUN_ID,
    delivered: true,
    ownerPID: 9999,
    ownerHost: HOST,
    ...overrides,
  }
}

const deadOwner = () => { throw Object.assign(new Error("no such process"), { code: "ESRCH" }) }
const liveOwner = () => true

// Released when a delivered admission's owner is definitively gone.
assert.equal(isStaleDeliveredAdmission(staleRun(), PID, HOST, deadOwner), true,
  "a delivered admission whose owner is dead must be recognised as stale")

// Never released while the owner process is still alive.
assert.equal(isStaleDeliveredAdmission(staleRun(), PID, HOST, liveOwner), false,
  "a live owner must never be released")

// Not released when delivery was never recorded.
assert.equal(isStaleDeliveredAdmission(staleRun({ delivered: false }), PID, HOST, deadOwner), false,
  "an undelivered admission is not a missed terminal")
assert.equal(isStaleDeliveredAdmission(staleRun({ delivered: undefined }), PID, HOST, deadOwner), false,
  "a missing delivery flag is not a missed terminal")

// Not released for a non-admitted status even with a dead owner.
assert.equal(isStaleDeliveredAdmission(staleRun({ status: "admitting" }), PID, HOST, deadOwner), false,
  "an admitting reservation is handled by the unstarted-recovery path, not this one")
assert.equal(isStaleDeliveredAdmission(staleRun({ status: "reserved" }), PID, HOST, deadOwner), false,
  "a reserved reservation is not a delivered admission")

// Not released for a reservation owned by a different host.
assert.equal(isStaleDeliveredAdmission(staleRun({ ownerHost: "other-host" }), PID, HOST, deadOwner), false,
  "a foreign host's reservation is not ours to release")

// Not released when the owner PID is the current process.
assert.equal(isStaleDeliveredAdmission(staleRun({ ownerPID: PID }), PID, HOST, deadOwner), false,
  "the current process can never be a dead owner")

// Not released for malformed or out-of-range owner PIDs.
for (const ownerPID of [0, -1, 1.5, NaN, 2147483648, "9999", null, undefined]) {
  assert.equal(isStaleDeliveredAdmission(staleRun({ ownerPID }), PID, HOST, deadOwner), false,
    `ownerPID=${String(ownerPID)} must not be treated as stale`)
}

// Not released for a malformed run id.
assert.equal(isStaleDeliveredAdmission(staleRun({ id: "not-a-loop-id" }), PID, HOST, deadOwner), false,
  "a malformed run id is not a valid reservation")
assert.equal(isStaleDeliveredAdmission(staleRun({ id: undefined }), PID, HOST, deadOwner), false,
  "a missing run id is not a valid reservation")

// Conservative on a non-ESRCH probe failure (e.g. EPERM): only ESRCH is proof.
const permDenied = () => { throw Object.assign(new Error("permission denied"), { code: "EPERM" }) }
assert.equal(isStaleDeliveredAdmission(staleRun(), PID, HOST, permDenied), false,
  "a non-ESRCH probe failure is not proof the owner is gone")

// Not released for a missing run.
assert.equal(isStaleDeliveredAdmission(undefined, PID, HOST, deadOwner), false,
  "a missing run is not stale")
assert.equal(isStaleDeliveredAdmission(null, PID, HOST, deadOwner), false,
  "a null run is not stale")

// isReservationOwnerGone: true only for a same-host, valid, dead owner.
assert.equal(isReservationOwnerGone(staleRun(), PID, HOST, deadOwner), true,
  "a dead same-host owner is gone")
assert.equal(isReservationOwnerGone(staleRun(), PID, HOST, liveOwner), false,
  "a live owner is not gone")
// Status/delivery are irrelevant to owner-gone; only ownership matters.
assert.equal(isReservationOwnerGone(staleRun({ status: "admitting", delivered: false }), PID, HOST, deadOwner), true,
  "owner-gone ignores status and delivery")

// isLocalReservationOwner: rejects foreign host, self PID, and invalid PIDs.
assert.equal(isLocalReservationOwner(staleRun(), PID, HOST), true,
  "a same-host, distinct, valid PID is a local owner")
assert.equal(isLocalReservationOwner(staleRun({ ownerHost: "other" }), PID, HOST), false,
  "a foreign host is not a local owner")
assert.equal(isLocalReservationOwner(staleRun({ ownerPID: PID }), PID, HOST), false,
  "the current process is not a separate local owner")
assert.equal(isLocalReservationOwner(staleRun({ ownerPID: 0 }), PID, HOST), false,
  "PID 0 is not a valid local owner")

console.log("stale admission recovery tests passed")
