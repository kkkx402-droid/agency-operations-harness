import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Harness } from "./harness.ts";
import { brief, candidate, issueTriage, signalInput, testViews } from "./product-fixtures.ts";
import { channelProfile, event, fact, platformProfile, snapshot } from "./snapshots.ts";
import { bindings, fixtureClock, offerInput, openInput, time, verifyInput } from "./synthetic.ts";

function expect<T>(label: string, expected: T, observed: T) {
  console.log(`${label} | expected=${JSON.stringify(expected)} observed=${JSON.stringify(observed)}`);
  assert.deepEqual(observed, expected);
}

const directory = mkdtempSync(join(tmpdir(), "agency-replay-"));
const path = join(directory, "work.sqlite");
const clock = fixtureClock();
let sequence = 0;
const id = () => `fixture-${++sequence}`;
let work = new Harness(path, { clock, id });
let externalEffects = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = () => {
  externalEffects++;
  throw new Error("The offline replay attempted an external request");
};
try {
  work.configure(bindings);
  const imported = work.importChannel(channelProfile, snapshot([event("north"), event("north"), event("west")]));
  expect("Duplicate channel event and two scopes", [2, 1], [imported.accepted, imported.ignored]);
  externalEffects += imported.upstreamWrites;
  let north = work.launch("desk-north");
  let west = work.launch("desk-west");
  const item = work.openCase(north, openInput("north"));
  const westItem = work.openCase(west, openInput("west"));
  expect("Cases per desk", [1, 1], [work.countCases(north), work.countCases(west)]);
  externalEffects += work.importPlatform(platformProfile, snapshot([fact("north"), fact("west")])).upstreamWrites;
  const draft = work.prepareDraft(north, { key: "draft", caseId: item.id, expectedRevision: item.revision, fields: ["status", "nextStep"] });
  expect("Draft provenance and unresolved input", [true, ["nextStep"]],
    [Boolean(draft.known.status?.evidenceRef), draft.missing.map(field => field.field)]);
  work.followCase(north, { caseId: item.id, expectedRevision: item.revision, key: "wait", action: "wait",
    waitingParty: "platform", reason: "Instruction missing in projection", nextAction: "Check next-step availability", checkAt: time("09:30") });
  const task = work.delegate(north, offerInput(item.id, item.revision + 1));
  work.recordEvidence({ id: "rule-source", caseId: item.id, kind: "source", observedAt: clock.now() });
  work.recordEvidence({ id: "west-source", caseId: westItem.id, kind: "source", observedAt: clock.now() });
  const first = work.flagIssue(north, signalInput(item.id, "rule-source", { impact: "urgent" }));
  const second = work.flagIssue(west, signalInput(westItem.id, "west-source"));

  work.close();
  clock.set(time("09:31"));
  work = new Harness(path, { clock, id });
  work.scan();
  work.scan();
  north = work.launch("desk-north");
  west = work.launch("desk-west");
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
  externalEffects += work.importPlatform(platformProfile, snapshot([fact("north", { revision: 2, observedAt: clock.now(),
    fields: { status: "ready", nextStep: "Continue to the practice form" } })], clock.now())).upstreamWrites;
  expect("Draft invalidated by new source version", "stale", work.readDraft(north, { draftId: draft.id }).status);
  const resumed = work.followCase(north, { ...verifyInput(item.id, current.revision), action: "resume",
    reason: "Source revision shows the next step", key: "resume" });
  const verifying = work.followCase(north, verifyInput(item.id, resumed.revision));
  work.recordEvidence({ id: "fixture-outcome", caseId: item.id, kind: "outcome",
    observedAt: clock.now(), outcome: "Partner can continue" });
  const closed = work.closeCase(north, { key: "close", caseId: item.id, expectedRevision: verifying.revision,
    resolution: "Partner can continue", evidenceRefs: ["fixture-outcome"] });
  expect("Case closed by original desk", ["closed", "desk-north"], [closed.state, closed.owner]);
  const issue = work.triageIssue(operator, { ...issueTriage, signals: [first.signalId, second.signalId] });
  expect("Closed case has independent product work", "investigating", work.caseIssues(north, closed.id)[0].state);
  const routed = work.routeIssue(operator, { key: "route", issueId: issue.id, expectedRevision: issue.revision,
    assignee: "engineering", nextCheck: time("10:30"), brief });
  const digest = work.dailyReport(operator, { date: "2030-02-04", timeZone: "UTC" });
  expect("Internal digest groups two agencies", [2, 2], [digest.issues[0].counts.agencies, digest.issues[0].counts.cases]);
  externalEffects += digest.externalDeliveries;
  const engineer = work.launch("engineering");
  const deliver = (build: string, expectedRevision: number) => work.deliverFix(engineer, {
    key: `deliver-${build}`, issueId: issue.id, expectedRevision, build,
    testRefs: [`test-${build}`], limitations: "Practice fixture only", nextCheck: time("10:30"),
  });
  const b1 = deliver("fixture-build-1", routed.revision);
  const rejected = work.verifyFix(qa, testViews("fixture-build-1", b1.revision, issue.id));
  expect("First build independent retest", ["engineering", false], [rejected.state, rejected.submissions.at(-1)?.retest?.passed]);
  const b2 = deliver("fixture-build-2", rejected.revision);
  const passed = work.verifyFix(qa, testViews("fixture-build-2", b2.revision, issue.id));
  expect("Second build independent retest", ["verified", true], [passed.state, passed.submissions.at(-1)?.retest?.passed]);

  const rule = work.proposeRule(work.launch("curator"), { ...candidate, effectiveAt: clock.now() });
  expect("Candidate absent from work context", 0, work.workContext(north).rules.length);
  work.reviewRule(operator, { key: "approve", ruleId: rule.id, expectedRevision: rule.revision,
    decision: "approve", reason: "Synthetic rule evidence checked" });
  expect("Approved rule loaded only into the applicable scope", [1, 0],
    [work.workContext(north).rules.length, work.workContext(west).rules.length]);
  expect("External effects", 0, externalEffects);
} finally {
  globalThis.fetch = realFetch;
  work.close();
  rmSync(directory, { recursive: true, force: true });
}
