import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import { CaseService } from "../src/service.ts";
import { Store } from "../src/store.ts";
import { bindings, fixtureClock, offerInput, openInput, projection, seedCase, time, verifyInput } from "../src/synthetic.ts";

function harness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "agency-test-"));
  const path = join(dir, "work.sqlite");
  const clock = fixtureClock();
  let service = new CaseService(path, { clock });
  let open = true;
  service.configure(bindings);
  const stop = () => {
    if (open) service.close();
    open = false;
  };
  t.after(() => { stop(); rmSync(dir, { recursive: true, force: true }); });
  return {
    path, clock, service,
    stop,
    restart() { stop(); service = new CaseService(path, { clock }); open = true; return service; },
  };
}
const denied = (fn: () => unknown, code: string) => assert.throws(fn, { code });
async function race(path: string, operation: string, entries: { principal: string; input: object }[]) {
  const gate = new SharedArrayBuffer(4);
  const workers = entries.map(entry => new Worker(new URL("./race-worker.ts", import.meta.url), {
    workerData: { ...entry, path, operation, gate },
  }));
  try {
    await Promise.all(workers.map(async worker => { assert.deepEqual(await once(worker, "message"), ["ready"]); }));
    const results = workers.map(async worker => (await once(worker, "message"))[0]);
    Atomics.store(new Int32Array(gate), 0, 1);
    Atomics.notify(new Int32Array(gate), 0);
    return (await Promise.all(results)).sort();
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

test("A01 stable conversation and persistent binding revocation", t => {
  const h = harness(t);
  const { actor, item } = seedCase(h.service);
  h.service.configure([{ ...bindings[0], thread: "renamed-thread" }]);
  assert.equal(h.service.caseDetails(actor, item.id).item.owner, actor.principal);
  const service = h.restart();
  const resumed = service.launch(actor.principal);
  assert.equal(service.caseDetails(resumed, item.id).item.conversation, "group-104");
  service.configure([{ ...bindings[0], generation: 2, enabled: false }]);
  denied(() => service.openCase(resumed, openInput("north")), "binding_unavailable");
  denied(() => service.launch(actor.principal), "binding_unavailable");
  service.configure([{ ...bindings[0], generation: 3 }]);
  denied(() => service.readInbox(resumed), "binding_unavailable");
  assert.equal(service.listCases(service.launch(actor.principal)).items.length, 1);
});

test("A02 duplicate active conversation rejected transactionally", t => {
  const { service } = harness(t);
  denied(() => service.configure([{ ...bindings[0], principal: "desk-duplicate" }]), "ambiguous_binding");
  denied(() => service.launch("desk-duplicate"), "binding_unavailable");
  assert.equal(seedCase(service).item.owner, "desk-north");
});

test("A03 cross-group reads, counts, history, inbox, cursor and writes are scoped", t => {
  const { service } = harness(t);
  const north = seedCase(service);
  const west = seedCase(service, "west");
  const extra = service.openCase(west.actor, openInput("west", { key: "intent-2", intent: "second-need" }));
  const page = service.listCases(west.actor, { limit: 1 });
  assert.equal(service.listCases(west.actor, { cursor: page.nextCursor }).items.length, 1);
  denied(() => service.listCases(north.actor, { cursor: page.nextCursor }), "invalid_cursor");
  assert.deepEqual(service.listCases(north.actor, { search: extra.goal, agency: extra.agency }).items, []);
  assert.equal(service.countCases(north.actor, { owner: west.actor.principal }), 0);
  assert.equal(service.countCases(north.actor, { search: north.item.goal }), 1);
  for (const id of [west.item.id, "does-not-exist"]) {
    denied(() => service.caseDetails(north.actor, id), "not_found");
    denied(() => service.followCase(north.actor, verifyInput(id, 1)), "not_found");
  }
  service.recordIntake(projection("west", { revision: 2 }));
  const [notice] = service.readInbox(west.actor).items;
  assert.equal(service.readInbox(north.actor).items.length, 0);
  denied(() => service.ackNotice(north.actor, { key: "ack-west", noticeId: notice.id }), "not_found");
  assert.equal(service.caseDetails(west.actor, west.item.id).timeline.items.length, 1);
});

test("A04 incomplete case rejected and owner derived", t => {
  const { service } = harness(t);
  service.recordIntake(projection("north"));
  const actor = service.launch("desk-north");
  for (const invalid of [{ nextAction: "" }, { checkAt: undefined }, { owner: "desk-west" }]) {
    denied(() => service.openCase(actor, openInput("north", invalid)), "invalid_input");
  }
  denied(() => service.openCase({ ...actor }, openInput("north")), "binding_unavailable");
  assert.equal(service.openCase(actor, openInput("north")).owner, actor.principal);
});

test("A05 replay after restart, conflicting payload and concurrent revision", async t => {
  const h = harness(t);
  const { item } = seedCase(h.service);
  const service = h.restart();
  const actor = service.launch("desk-north");
  assert.deepEqual(service.openCase(actor, openInput("north")), JSON.parse(JSON.stringify(item)));
  denied(() => service.openCase(actor, openInput("north", { goal: "Different goal" })), "key_conflict");
  denied(() => service.openCase(actor, openInput("north", { key: "new-key" })), "intent_conflict");
  const actions = ["verify-a", "verify-b"].map(key => ({
    principal: actor.principal, input: { ...verifyInput(item.id, item.revision), key },
  }));
  assert.deepEqual(await race(h.path, "follow", actions), ["committed", "stale_revision"]);
  assert.equal(service.caseDetails(actor, item.id).timeline.items.length, 2);
});

test("A06 only related outcome evidence closes a verifying case", t => {
  const { service, clock } = harness(t);
  const { item, actor } = seedCase(service);
  const verifying = service.followCase(actor, verifyInput(item.id, 1));
  const close = { caseId: item.id, expectedRevision: verifying.revision, key: "close", resolution: "Partner continued" };
  service.recordEvidence({ id: "reply", caseId: item.id, observedAt: clock.now(), kind: "reply" });
  denied(() => service.closeCase(actor, { ...close, evidenceRefs: ["reply"] }), "missing_verification");
  service.recordEvidence({ id: "old-target", caseId: item.id, observedAt: clock.now(),
    kind: "outcome", outcome: "Partner can continue" });
  service.followCase(actor, { ...verifyInput(item.id, 2), action: "resume", key: "correct-target", businessRef: "application-corrected" });
  const recheck = service.followCase(actor, { ...verifyInput(item.id, 3), key: "verify-corrected" });
  const corrected = { ...close, expectedRevision: recheck.revision };
  denied(() => service.closeCase(actor, { ...corrected, evidenceRefs: ["old-target"] }), "missing_verification");
  service.recordEvidence({ id: "outcome", caseId: item.id, observedAt: clock.now(), kind: "outcome", outcome: "Partner can continue" });
  assert.equal(service.closeCase(actor, { ...corrected, evidenceRefs: ["outcome"] }).state, "closed");
  clock.set(time("11:00"));
  assert.equal(service.scan().dueCases, 0);
  assert.equal(service.readInbox(actor).items.length, 0);
});

test("A07 racing specialist workers commit one claim with fixed ownership", async t => {
  const { service, path } = harness(t);
  const { actor, item } = seedCase(service);
  const task = service.delegate(actor, offerInput(item.id, 1));
  const entries = ["claim-a", "claim-b"].map(key => ({
    principal: "qa", input: { taskId: task.id, key, expectedRevision: 1 },
  }));
  assert.deepEqual(await race(path, "claim", entries), ["committed", "stale_revision"]);
  denied(() => service.claimTask(service.launch("qa-other"), entries[0].input), "not_found");
  assert.equal(service.caseDetails(actor, item.id).item.owner, actor.principal);
});

test("A08 explicit rework preserves both results and requires owner review", t => {
  const { service, clock } = harness(t);
  const { actor, item } = seedCase(service);
  const qa = service.launch("qa");
  const task = service.delegate(actor, offerInput(item.id, 1));
  service.claimTask(qa, { key: "claim", taskId: task.id, expectedRevision: 1 });
  const first = { taskId: task.id, expectedRevision: 2, reviewAt: time("10:00"), key: "return",
    result: "Partner view compared", unknowns: ["Operator view unavailable"], evidenceRefs: [] };
  denied(() => service.returnTask(qa, first), "missing_evidence");
  service.returnTask(qa, { ...first, blocker: "Operator test identity unavailable" });
  const review = { taskId: task.id, expectedRevision: 3, key: "review",
    reason: "Compare both views", decision: "reject", dueAt: time("09:45") };
  denied(() => service.reviewTask(qa, review), "not_found");
  service.reviewTask(actor, review);
  service.claimTask(qa, { key: "claim-again", taskId: task.id, expectedRevision: 4 });
  service.recordEvidence({ id: "two-views", caseId: item.id, taskId: task.id, kind: "source", observedAt: clock.now() });
  const returned = service.returnTask(qa, { ...first, key: "return-again", expectedRevision: 5,
    unknowns: [], evidenceRefs: ["two-views"] });
  assert.equal(returned.state, "returned");
  const accepted = service.reviewTask(actor, { ...review, expectedRevision: 6, key: "accept", decision: "accept" });
  assert.equal(accepted.state, "accepted");
  assert.deepEqual(accepted.results.map(result => result.review?.decision), ["reject", "accept"]);
});

test("A09 overlapping deadlines and required task closure guard", t => {
  const { service, clock } = harness(t);
  const { actor, item } = seedCase(service);
  service.delegate(actor, offerInput(item.id, 1, { dueAt: time("09:20") }));
  service.delegate(actor, offerInput(item.id, 2, { key: "offer-2", dueAt: time("11:00") }));
  assert.equal(service.caseDetails(actor, item.id).item.effectiveCheckAt, time("09:20"));
  service.followCase(actor, verifyInput(item.id, 3));
  service.recordEvidence({ id: "outcome", caseId: item.id, observedAt: clock.now(), kind: "outcome", outcome: "Partner can continue" });
  denied(() => service.closeCase(actor, { caseId: item.id, expectedRevision: 4, key: "close",
    resolution: "Partner continued", evidenceRefs: ["outcome"] }), "required_task_open");
});

test("A10 durable due scan across restart and idle scheduler", t => {
  const h = harness(t);
  const { item } = seedCase(h.service);
  assert.deepEqual(h.service.scan(), { at: time("09:00"), dueCases: 0, dueTasks: 0, modelCalls: 0 });
  h.clock.set(time("09:31"));
  h.stop();
  for (let processId = 0; processId < 2; processId++) {
    const restarted = spawnSync(process.execPath, ["test/scanner-process.ts", h.path, h.clock.now()], {
      encoding: "utf8", env: {}, timeout: 10_000,
    });
    assert.equal(restarted.status, 0, restarted.stderr);
    assert.deepEqual(JSON.parse(restarted.stdout), { at: time("09:31"), dueCases: 1, dueTasks: 0, modelCalls: 0 });
  }
  const service = h.restart();
  const actor = service.launch("desk-north");
  const inbox = service.readInbox(actor).items;
  assert.deepEqual(inbox.map(notice => [notice.subject, notice.reason]), [[item.id, "case_due"]]);
  service.ackNotice(actor, { key: "due-ack", noticeId: inbox[0].id });
  service.scan();
  assert.equal(service.readInbox(actor).items.length, 0);
  assert.equal(service.caseDetails(actor, item.id).item.state, "active");
});

test("A11 owner review and unclaimed offer escalate once after grace", t => {
  const h = harness(t);
  const { item, actor } = seedCase(h.service);
  const qa = h.service.launch("qa");
  const first = h.service.delegate(actor, offerInput(item.id, 1, { dueAt: time("09:10") }));
  const second = h.service.delegate(actor, offerInput(item.id, 2, { key: "offer-2" }));
  h.service.claimTask(qa, { taskId: second.id, expectedRevision: 1, key: "qa-claim" });
  h.service.returnTask(qa, { taskId: second.id, expectedRevision: 2, key: "qa-return", result: "Need a fixture",
    blocker: "No scoped fixture", unknowns: [], evidenceRefs: [], reviewAt: time("09:15") });
  h.clock.set(time("09:29"));
  h.service.scan();
  const operator = h.service.launch("operator");
  assert.deepEqual(h.service.readInbox(operator).items.map(n => n.subject), [first.id]);
  h.clock.set(time("09:30"));
  h.service.scan();
  h.service.scan();
  assert.deepEqual(h.service.readInbox(operator).items.map(n => n.reason).sort(), ["offer_overdue", "review_overdue"]);
  assert(h.service.readInbox(actor).items.some(n => n.subject === second.id && n.reason === "review_overdue"));
  assert(h.service.readInbox(qa).items.some(n => n.subject === first.id && n.reason === "task_due"));
});

test("A12 rollback, expired lease, superseded notice and uncertain receipt reconciliation", t => {
  const h = harness(t);
  const { item, actor } = seedCase(h.service);
  const store = new Store(h.path);
  store.db.exec("CREATE TRIGGER interrupt_receipt BEFORE INSERT ON receipt BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
  assert.throws(() => h.service.delegate(actor, offerInput(item.id, 1)), /interrupted/);
  assert.equal(h.service.caseDetails(actor, item.id).tasks.length, 0);
  assert.equal(h.service.caseDetails(actor, item.id).timeline.items.length, 1);
  assert.equal(h.service.readInbox(h.service.launch("qa")).items.length, 0);
  store.db.exec("DROP TRIGGER interrupt_receipt");
  store.close();
  h.clock.set(time("09:31"));
  h.service.scan();
  const first = h.service.leaseNext(actor, 1)!;
  h.clock.set(time("09:32"));
  const second = h.service.leaseNext(actor)!;
  assert.notEqual(first.deliveryKey, second.deliveryKey);
  denied(() => h.service.ackNotice(actor, { key: "stale", noticeId: first.id, deliveryKey: first.deliveryKey }), "delivery_unavailable");
  h.service.startDelivery(actor, second.id, second.deliveryKey!, "verify");
  h.clock.set(time("09:33"));
  let service = h.restart();
  service.scan();
  const resumed = service.launch("desk-north");
  assert.equal(service.readInbox(resumed).items[0].state, "reconcile");
  assert.equal(service.leaseNext(resumed), undefined);
  const operator = service.launch("operator");
  denied(() => service.reconcileNotice(operator, second.id, second.deliveryKey!, "verify"), "ambiguous_delivery");
  service.followCase(resumed, verifyInput(item.id, 1));
  service.reconcileNotice(operator, second.id, second.deliveryKey!, "verify");
  assert.equal(service.readInbox(resumed).items.length, 0);
  h.clock.set(time("11:00"));
  service.scan();
  const third = service.leaseNext(resumed)!;
  service.followCase(resumed, { ...verifyInput(item.id, 2), action: "resume", checkAt: time("11:30"), key: "reschedule" });
  denied(() => service.startDelivery(resumed, third.id, third.deliveryKey!, "new-work"), "delivery_unavailable");
  assert.equal(service.readInbox(resumed).items.length, 0);
});
