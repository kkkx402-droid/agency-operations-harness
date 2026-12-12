import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { Harness } from "../src/harness.ts";
import { bindings, fixtureClock, seedCase, time, verifyInput } from "../src/synthetic.ts";
import { brief, candidate, issueTriage, signalInput, testViews } from "../src/product-fixtures.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "agency-product-"));
  const clock = fixtureClock();
  const work = new Harness(join(dir, "work.sqlite"), { clock });
  work.configure(bindings);
  t.after(() => { work.close(); rmSync(dir, { recursive: true, force: true }); });
  const north = seedCase(work);
  const west = seedCase(work, "west");
  work.recordEvidence({ id: "rule-source", caseId: north.item.id, kind: "source", observedAt: clock.now() });
  work.recordEvidence({ id: "west-source", caseId: west.item.id, kind: "source", observedAt: clock.now() });
  return { work, clock, north, west, operations: work.launch("operator"), engineer: work.launch("engineering"),
    qa: work.launch("qa"), curator: work.launch("curator") };
}

function matched(set: ReturnType<typeof setup>, urgent = false) {
  const { work, north, west, operations } = set;
  const first = work.flagIssue(north.actor, signalInput(north.item.id, "rule-source", { impact: urgent ? "urgent" : "normal" }));
  const second = work.flagIssue(west.actor, signalInput(west.item.id, "west-source"));
  const issue = work.triageIssue(operations, { ...issueTriage, signals: [first.signalId, second.signalId] });
  return { issue, first, second };
}
const routeInput = (issueId: string, expectedRevision: number) =>
  ({ key: "route", issueId, expectedRevision, assignee: "engineering", nextCheck: time("10:30"), brief });
const deliverInput = (issueId: string, expectedRevision: number, build = "fixture-build-1") =>
  ({ key: `deliver-${build}`, issueId, expectedRevision, build, testRefs: [`test-${build}`],
    limitations: "Practice fixture only", nextCheck: time("10:30") });

test("A14 separate causes, audited grouping, private signals and redacted engineering view", t => {
  const { work, north, west, operations, engineer } = setup(t);
  const first = work.flagIssue(north.actor, signalInput(north.item.id, "rule-source"));
  const other = work.flagIssue(west.actor, signalInput(west.item.id, "west-source", { actual: "Synthetic permission denied" }));
  const match = work.flagIssue(west.actor, signalInput(west.item.id, "west-source", { key: "signal-2" }));
  const issue = work.triageIssue(operations, { ...issueTriage, signals: [first.signalId] });
  const distinct = work.triageIssue(operations, { ...issueTriage, key: "triage-other", classification: "authorization",
    cause: "missing-entitlement", signals: [other.signalId] });
  assert.notEqual(issue.id, distinct.id);
  assert.throws(() => work.triageIssue(operations, { ...issueTriage, key: "incorrect",
    issueId: issue.id, expectedRevision: issue.revision, classification: "authorization",
    cause: "missing-entitlement", signals: [other.signalId] }), { code: "different_cause" });
  const merged = work.triageIssue(operations, { ...issueTriage, key: "merge", issueId: issue.id,
    expectedRevision: issue.revision, signals: [match.signalId] });
  assert.deepEqual(merged.signalIds, [first.signalId, match.signalId]);
  assert.equal(work.listIssues(engineer).items.length, 0);
  assert.throws(() => work.routeIssue(operations, { ...routeInput(merged.id, merged.revision),
    brief: { ...brief, scenario: "Check group-104" } }), { code: "unredacted_brief" });
  work.routeIssue(operations, routeInput(merged.id, merged.revision));
  const view = work.listIssues(engineer).items;
  assert.equal(view.length, 1);
  assert.match(JSON.stringify(view), /"counts":\{"agencies":2,"cases":2,"signals":2\}/);
  for (const privateValue of ["fictional-north", "fictional-west", "group-104", "west-source", first.signalId]) {
    assert(!JSON.stringify(view).includes(privateValue));
  }
  assert.deepEqual(work.listIssues(north.actor).items, [{ id: merged.id, state: "engineering" }]);
});

test("A15 case closure leaves linked issue in its own active queue", t => {
  const set = setup(t);
  const { work, north, clock } = set;
  const { issue } = matched(set);
  const verifying = work.followCase(north.actor, verifyInput(north.item.id, 1));
  work.recordEvidence({ id: "closure-proof", caseId: north.item.id, observedAt: clock.now(), kind: "outcome",
    outcome: "Partner can continue" });
  work.closeCase(north.actor, { key: "close", caseId: north.item.id, expectedRevision: verifying.revision,
    resolution: "Workaround completed", evidenceRefs: ["closure-proof"] });
  assert.equal(work.caseDetails(north.actor, north.item.id).item.state, "closed");
  assert.deepEqual(work.caseIssues(north.actor, north.item.id), [{ id: issue.id, state: "investigating", nextCheck: time("10:30") }]);
});

test("A16 engineering cannot self-verify, QA evaluates two separate identities on each build", t => {
  const set = setup(t);
  const { work, north, west, operations, engineer, qa } = set;
  const { issue } = matched(set);
  const routed = work.routeIssue(operations, routeInput(issue.id, issue.revision));
  const submission = work.deliverFix(engineer, deliverInput(routed.id, routed.revision));
  const first = testViews("fixture-build-1", submission.revision, submission.id);
  assert.deepEqual(first.probes.map(probe => probe.pass), [false, true]);
  assert.throws(() => work.verifyFix(engineer, first), { code: "not_found" });
  assert.throws(() => work.verifyFix(qa, { ...first, build: "fixture-build-2" }), { code: "wrong_build" });
  assert.throws(() => work.verifyFix(qa, { ...first, probes: [first.probes[1], first.probes[0]] }), { code: "invalid_retest" });
  const rejected = work.verifyFix(qa, first);
  assert.equal(rejected.state, "engineering");
  assert.throws(() => work.deliverFix(engineer, { ...deliverInput(issue.id, rejected.revision), key: "old-build" }),
    { code: "build_already_tested" });
  const correction = work.deliverFix(engineer, deliverInput(issue.id, rejected.revision, "fixture-build-2"));
  const second = testViews("fixture-build-2", correction.revision, correction.id);
  assert.deepEqual(second.probes.map(probe => probe.pass), [true, true]);
  const verified = work.verifyFix(qa, second);
  assert.equal(verified.state, "verified");
  assert.deepEqual(verified.submissions.map(run => run.retest?.passed), [false, true]);
  for (const desk of [north.actor, west.actor]) assert(work.readInbox(desk).items.some(n => n.reason === "fix_verified"));
  const later = work.flagIssue(west.actor, signalInput(west.item.id, "west-source", { key: "fresh-failure" }));
  const recurrence = work.triageIssue(operations, { ...issueTriage, key: "regression", signals: [later.signalId] });
  assert.equal(recurrence.state, "investigating");
  assert.equal(recurrence.recurrenceOf, verified.id);
});

test("A17 identical local-date digest across UTC midnight, carry-over and immediate urgency", t => {
  const set = setup(t);
  const { work, clock, operations, west } = set;
  const { issue, first } = matched(set, true);
  assert.deepEqual(work.readInbox(operations).items.map(n => [n.reason, n.subject]), [["urgent_signal", first.signalId]]);
  clock.set("2030-02-05T09:00:00.000Z");
  work.flagIssue(west.actor, signalInput(west.item.id, "west-source", { key: "next-day" }));
  clock.set("2030-02-05T23:55:00.000Z");
  const query = { date: "2030-02-05", timeZone: "America/Los_Angeles" };
  const initial = work.dailyReport(operations, query);
  clock.set("2030-02-06T00:05:00.000Z");
  assert.deepEqual(work.dailyReport(operations, query), initial);
  assert.equal(initial.issues[0].id, issue.id);
  assert.equal(initial.issues[0].carryOver, true);
  assert.deepEqual(initial.issues[0].counts, { agencies: 2, cases: 2, signals: 2 });
  assert.deepEqual(initial.newSignals, { agencies: 1, cases: 1, signals: 1 });
  assert.equal(initial.casesOverdue.length, 2);
  assert.equal(initial.externalDeliveries, 0);
});

test("A18 candidates confer no authority and local evidence cannot be promoted globally", t => {
  const { work, north, west, curator, operations } = setup(t);
  assert.throws(() => work.proposeRule(curator, { ...candidate, scope: { kind: "global" } }),
    { code: "invalid_rule_scope" });
  assert.throws(() => work.proposeRule(curator, { ...candidate, scope: { kind: "agency", agency: west.item.agency } }),
    { code: "invalid_rule_scope" });
  const item = work.proposeRule(curator, candidate);
  const review = { key: "review", ruleId: item.id, expectedRevision: 1, decision: "approve", reason: "Synthetic review" };
  assert.throws(() => work.reviewRule(curator, review), { code: "not_found" });
  assert.deepEqual(work.workContext(north.actor).rules, []);
  assert.equal(work.reviewRule(operations, { ...review, decision: "reject" }).state, "rejected");
  assert.deepEqual(work.workContext(north.actor).rules, []);
});

test("A19 approval, independent supersession, expiry, withdrawal and no authority change", t => {
  const { work, clock, north, west, curator, operations } = setup(t);
  const item = work.proposeRule(curator, candidate);
  const approve = (id: string, key: string) =>
    work.reviewRule(operations, { key, ruleId: id, expectedRevision: 1, decision: "approve", reason: "Checked evidence and scope" });
  assert.equal(approve(item.id, "approve-v1").state, "active");
  assert.deepEqual(work.workContext(west.actor).rules, []);
  const second = work.proposeRule(curator, { ...candidate, key: "old-pending", effectiveAt: time("09:05") });
  const recent = work.proposeRule(curator, { ...candidate, key: "new", effectiveAt: time("09:15"), expiresAt: time("09:30") });
  assert.equal(approve(recent.id, "approve-v3").state, "approved");
  assert.throws(() => approve(second.id, "approve-old"), { code: "stale_rule" });
  assert.deepEqual(work.workContext(north.actor).rules.map(rule => rule.version), [1]);
  clock.set(time("09:15"));
  assert.deepEqual(work.workContext(north.actor).rules.map(rule => rule.version), [3]);
  assert.throws(() => work.followCase(north.actor, verifyInput(west.item.id, 1)), { code: "not_found" });
  const verifying = work.followCase(north.actor, verifyInput(north.item.id, 1));
  assert.equal(verifying.revision, 2);
  const timeline = work.caseDetails(north.actor, north.item.id).timeline.items;
  assert.deepEqual(timeline.at(-1)?.context?.rules, [recent.id]);
  clock.set(time("09:30"));
  work.scan();
  assert.deepEqual(work.workContext(north.actor).rules, []);
  const next = work.proposeRule(curator, { ...candidate, key: "new-again", effectiveAt: clock.now() });
  const active = approve(next.id, "approve-v4");
  assert.equal(work.reviewRule(operations, { key: "withdraw", ruleId: next.id, expectedRevision: active.revision,
    decision: "withdraw", reason: "Procedure no longer applies" }).state, "retired");
  assert.deepEqual(work.workContext(north.actor).rules, []);
});
