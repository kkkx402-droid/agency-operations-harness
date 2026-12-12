import { Harness } from "./harness.ts";
import { addMs } from "./model.ts";
import { brief, candidate, issueTriage, signalInput } from "./product-fixtures.ts";
import { channelProfile, event, fact, platformProfile, snapshot } from "./snapshots.ts";
import { bindings, offerInput, openInput, source17, verifyInput } from "./synthetic.ts";

export function seedDemo(work: Harness, at: string) {
  work.configure(bindings);
  const hour = (delta: number) => addMs(at, delta * 60_000);
  const channel = [
    event("north", { observedAt: hour(-60) }), event("west", { observedAt: hour(-60) }),
    event("north", { event: "18", observedAt: hour(-40) }), event("west", { event: "18", observedAt: hour(-20) }),
  ];
  work.importChannel(channelProfile, snapshot(channel, at));
  work.importPlatform(platformProfile, snapshot([fact("north", { observedAt: hour(-60) }), fact("west", { observedAt: hour(-50) })], at));
  work.importChannel({ provider: "fictional-secondary", conversations: ["group-104"] }, { status: 503 });
  const north = work.launch("desk-north");
  const west = work.launch("desk-west");
  const operator = work.launch("operator");
  const qa = work.launch("qa");
  const engineer = work.launch("engineering");
  const curator = work.launch("curator");
  const primary = work.openCase(north, openInput("north", { checkAt: hour(-15), goal: "Find the next application step" }));
  const waiting = work.openCase(west, openInput("west", { checkAt: hour(20), goal: "Confirm the required document" }));
  const verifying = work.openCase(north, openInput("north", {
    source: { ...source17, event: "18" }, key: "intake-verification", goal: "Confirm the practice application can proceed", checkAt: hour(10),
  }));
  work.openCase(west, openInput("west", {
    source: { ...source17, event: "18" }, key: "intake-active", goal: "Check a missing application field",
    nextAction: "Compare the field with the source snapshot", checkAt: hour(50),
  }));
  work.followCase(west, {
    caseId: waiting.id, expectedRevision: waiting.revision, key: "waiting", action: "wait",
    waitingParty: "agency", reason: "A document type needs confirmation", nextAction: "Confirm the document type", checkAt: hour(20),
  });
  work.followCase(north, { ...verifyInput(verifying.id, verifying.revision), checkAt: hour(10) });
  work.recordEvidence({ id: "rule-source", caseId: primary.id, observedAt: hour(-30), kind: "source" });
  work.recordEvidence({ id: "west-observation", caseId: waiting.id, observedAt: hour(-30), kind: "source" });
  work.delegate(north, offerInput(primary.id, 1, { dueAt: hour(15), evidenceRefs: ["rule-source"] }));
  const offered = work.delegate(west, offerInput(waiting.id, 2, { dueAt: hour(15), key: "offer-west",
    objective: "Check the displayed document requirement", evidenceRefs: ["west-observation"] }));
  work.claimTask(qa, { key: "demo-claim", taskId: offered.id, expectedRevision: 1 });
  work.returnTask(qa, { key: "demo-return", taskId: offered.id, expectedRevision: 2, result: "Document requirement found",
    evidenceRefs: ["west-observation"], unknowns: [], reviewAt: hour(10) });
  const first = work.flagIssue(north, signalInput(primary.id, "rule-source", { impact: "urgent" }));
  const other = work.flagIssue(west, signalInput(waiting.id, "west-observation", { actual: "The document type label is ambiguous" }));
  const issue = work.triageIssue(operator, { ...issueTriage, signals: [first.signalId], nextCheck: hour(30) });
  work.triageIssue(operator, { ...issueTriage, key: "triage-draft", cause: "unclear-label", classification: "navigation",
    signals: [other.signalId], nextCheck: hour(30) });
  const routed = work.routeIssue(operator, { key: "demo-route", issueId: issue.id, expectedRevision: issue.revision,
    assignee: "engineering", nextCheck: hour(30), brief });
  work.deliverFix(engineer, { key: "demo-build", issueId: issue.id, expectedRevision: routed.revision,
    build: "fixture-build-1", nextCheck: hour(30), testRefs: ["fixture-unit-test"], limitations: "Synthetic build fixture" });
  work.proposeRule(curator, { ...candidate, effectiveAt: hour(0) });
}
