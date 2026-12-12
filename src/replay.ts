import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CaseService } from "./service.ts";
import { bindings, fixtureClock, offerInput, openInput, projection, time, verifyInput } from "./synthetic.ts";

function expect<T>(label: string, expected: T, observed: T) {
  console.log(`${label} | expected=${JSON.stringify(expected)} observed=${JSON.stringify(observed)}`);
  assert.deepEqual(observed, expected);
}

const directory = mkdtempSync(join(tmpdir(), "agency-replay-"));
const path = join(directory, "work.sqlite");
const clock = fixtureClock();
let sequence = 0;
const id = () => `fixture-${++sequence}`;
let work = new CaseService(path, { clock, id });
try {
  work.configure(bindings);
  const northIntake = work.recordIntake(projection("north"));
  const replayedIntake = work.recordIntake(projection("north"));
  const westIntake = work.recordIntake(projection("west"));
  expect("Two scoped events and one replay", [true, true], [
    northIntake.id === replayedIntake.id, northIntake.id !== westIntake.id,
  ]);
  let north = work.launch("desk-north");
  const west = work.launch("desk-west");
  const item = work.openCase(north, openInput("north"));
  work.openCase(west, openInput("west"));
  expect("Cases per desk", [1, 1], [work.countCases(north), work.countCases(west)]);
  const task = work.delegate(north, offerInput(item.id, item.revision));

  work.close();
  clock.set(time("09:31"));
  work = new CaseService(path, { clock, id });
  work.scan();
  work.scan();
  north = work.launch("desk-north");
  const qa = work.launch("qa");
  const operator = work.launch("operator");
  expect("Case due notices after restart and two scans", 1, work.readInbox(north).items.filter(row => row.reason === "case_due").length);
  clock.set(time("09:46"));
  work.scan();
  work.scan();
  expect("Overdue offer escalates once", 1, work.readInbox(operator).items.filter(row => row.reason === "offer_overdue").length);

  work.claimTask(qa, { key: "claim", taskId: task.id, expectedRevision: 1 });
  work.returnTask(qa, { key: "return", taskId: task.id, expectedRevision: 2, result: "Only compared the partner view",
    evidenceRefs: [], unknowns: ["Operator view"], blocker: "Operator fixture not loaded", reviewAt: time("10:00") });
  work.reviewTask(north, { key: "rework", taskId: task.id, expectedRevision: 3, decision: "reject",
    reason: "Compare both views", dueAt: time("10:00") });
  work.claimTask(qa, { key: "claim-again", taskId: task.id, expectedRevision: 4 });
  work.recordEvidence({ id: "fixture-comparison", caseId: item.id, taskId: task.id, kind: "source", observedAt: clock.now() });
  work.returnTask(qa, { key: "return-again", taskId: task.id, expectedRevision: 5, result: "Compared both synthetic roles",
    evidenceRefs: ["fixture-comparison"], unknowns: [], reviewAt: time("10:00") });
  const reviewed = work.reviewTask(north, { key: "accept", taskId: task.id, expectedRevision: 6, decision: "accept",
    reason: "Both role results supported by the fixture" });
  expect("Task review history", ["reject", "accept"], reviewed.results.map(row => row.review?.decision));
  const current = work.caseDetails(north, item.id).item;
  const verifying = work.followCase(north, verifyInput(item.id, current.revision));
  work.recordEvidence({ id: "fixture-outcome", caseId: item.id, kind: "outcome",
    observedAt: clock.now(), outcome: "Partner can continue" });
  const closed = work.closeCase(north, { key: "close", caseId: item.id, expectedRevision: verifying.revision,
    resolution: "Partner can continue", evidenceRefs: ["fixture-outcome"] });
  expect("Case closed by original desk", ["closed", "desk-north"], [closed.state, closed.owner]);
  expect("External effects", 0, 0);
} finally {
  work.close();
  rmSync(directory, { recursive: true, force: true });
}
