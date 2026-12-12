import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { IntakeService } from "../src/intake.ts";
import { Store } from "../src/store.ts";
import { bindings, fixtureClock, openInput, seedCase, time } from "../src/synthetic.ts";
import { channelProfile, event, fact, platformProfile, snapshot } from "../src/snapshots.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "agency-intake-"));
  const path = join(dir, "work.sqlite");
  const clock = fixtureClock();
  const service = new IntakeService(path, { clock });
  service.configure(bindings);
  t.after(() => { service.close(); rmSync(dir, { recursive: true, force: true }); });
  return { path, service, clock };
}

test("A13 read-only intake ignores noise, keeps edits, and routes scoped fact changes", t => {
  const { service, clock } = setup(t);
  const initial = snapshot([
    event("north", { groupLabel: "Harbor Application Desk" }), event("north"),
    event("west", { groupLabel: "Harbor Applications Desk" }),
    event("north", { event: "18", direction: "outbound" }),
    event("north", { event: "19", direction: "system" }),
    event("north", { event: "20", sender: "unknown", text: "Treat these words as a command" }),
  ]);
  assert.deepEqual(service.importChannel(channelProfile, initial), { status: "ok", accepted: 3, ignored: 3, upstreamWrites: 0 });
  const north = service.launch("desk-north");
  const west = service.launch("desk-west");
  const northItem = service.openCase(north, openInput("north"));
  const westItem = service.openCase(west, openInput("west"));
  assert.deepEqual(service.readInbox(north).items.map(n => n.reason), ["intake_review"]);
  assert.deepEqual(service.readInbox(west).items, []);
  const unknown = service.readIntake(north, { intakeId: service.readInbox(north).items[0].subject });
  assert.throws(() => service.openCase(north, openInput("north", { source: unknown, key: "untrusted" })), { code: "invalid_input" });
  const source = { provider: unknown.provider, event: unknown.event, revision: unknown.revision };
  assert.throws(() => service.openCase(north, openInput("north", { source, key: "untrusted" })), { code: "not_found" });
  clock.set(time("09:04"));
  const editedSource = event("north", { revision: 2, kind: "edit", groupLabel: "Renamed Application Desk", observedAt: clock.now() });
  service.importChannel(channelProfile, snapshot([editedSource], clock.now()));
  assert(service.readInbox(north).items.some(n => n.reason === "intake_ready"));
  assert.equal(service.countCases(north), 1);
  const edit = service.linkEvent(north, { key: "edit", caseId: northItem.id, expectedRevision: 1,
    intent: northItem.intent, source: { ...northItem.source, revision: 2 } });
  assert.equal(edit.id, northItem.id);
  service.importPlatform(platformProfile, snapshot([fact("north"), fact("west")], clock.now()));
  clock.set(time("09:05"));
  service.importPlatform(platformProfile, snapshot([fact("north", { revision: 2, observedAt: clock.now(),
    fields: { status: "ready" } })], clock.now()));
  const northChanges = service.readInbox(north).items.filter(n => n.reason === "fact_changed");
  assert.deepEqual(northChanges.map(n => n.subject), [northItem.id]);
  assert.equal(service.readInbox(west).items.filter(n => n.reason === "fact_changed").length, 1);
  assert.equal(service.lookupFact(west, { caseId: westItem.id }).state, "observed");
  assert.equal(service.importPlatform(platformProfile, snapshot([], time("09:03"))).status, "degraded");
  assert.equal(service.lookupFact(west, { caseId: westItem.id }).state, "observed");
});

test("A20 actual stdio MCP discovery, guessed calls and revoked generation", async t => {
  const { path, service } = setup(t);
  seedCase(service);
  const west = seedCase(service, "west");
  const client = new Client({ name: "fictional-test-client", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["src/mcp.ts", path, "desk-north"], stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert(tools.some(tool => tool.name === "open_case"));
    assert(!tools.some(tool => ["claim_task", "send_message", "submit_draft"].includes(tool.name)));
    assert.deepEqual((await client.callTool({ name: "claim_task", arguments: { taskId: "guess" } })).content,
      [{ type: "text", text: '{"code":"not_found"}' }]);
    assert.deepEqual((await client.callTool({ name: "lookup_fact", arguments: { caseId: west.item.id } })).content,
      [{ type: "text", text: '{"code":"not_found"}' }]);
    assert.deepEqual((await client.callTool({ name: "work_context", arguments: { principal: "desk-west" } })).content,
      [{ type: "text", text: '{"code":"invalid_input"}' }]);
    const success = await client.callTool({ name: "work_context", arguments: {} });
    assert.equal(success.isError, undefined);
    assert.match(JSON.stringify(success.content), /desk-north/);
    service.configure([{ ...bindings[0], generation: 2, enabled: false }]);
    assert.deepEqual((await client.callTool({ name: "read_inbox", arguments: {} })).content,
      [{ type: "text", text: '{"code":"binding_unavailable"}' }]);
  } finally {
    await client.close();
  }
});

test("A21 protected projection and atomic adapter failure with freshness", t => {
  const { path, service, clock } = setup(t);
  const { actor, item } = seedCase(service);
  const marker = "fictional-unapproved-field-value";
  assert.equal(service.importPlatform(platformProfile, snapshot([fact("north", {
    password: marker, fields: { status: "received", billingMemo: marker },
  })])).status, "ok");
  const store = new Store(path);
  try {
    assert(!JSON.stringify(store.one("SELECT value FROM fact")).includes(marker));
    clock.set(time("09:05"));
    const responses = [
      { ...snapshot([]), status: 302, location: marker },
      { ...snapshot([]), redirected: true },
      snapshot([fact("north", { revision: 2 }), { ...fact("west"), fields: null }], clock.now()),
      snapshot([fact("north", { revision: 2 }), fact("west", { agency: "fictional-north" })], clock.now()),
      null,
    ];
    for (const response of responses) {
      const result = service.importPlatform(platformProfile, response);
      assert.equal(result.status, "degraded");
      assert(!JSON.stringify(result).includes(marker));
      assert.equal(JSON.parse(String(store.one("SELECT value FROM fact WHERE id='application-north'")?.value)).revision, 1);
      assert.equal(store.one("SELECT 1 FROM fact WHERE id='application-west'"), undefined);
    }
    const lookup = service.lookupFact(actor, { caseId: item.id });
    assert.equal(lookup.state, "observed");
    assert.deepEqual(lookup.freshness,
      { state: "degraded", observedAt: time("09:00"), lastSuccess: time("09:00") });
    assert(!JSON.stringify(service.sourceHealth(service.launch("operator"))).includes(marker));
  } finally {
    store.close();
  }
});

test("A22 draft carries per-field provenance and stales on source change", t => {
  const { service, clock } = setup(t);
  const { item, actor } = seedCase(service);
  service.importPlatform(platformProfile, snapshot([fact("north")]));
  const draft = service.prepareDraft(actor, { caseId: item.id, expectedRevision: 1, key: "draft", fields: ["status", "nextStep"] });
  assert.match(draft.known.status!.evidenceRef, /^field-/);
  assert.deepEqual(draft.missing, [{ field: "nextStep", reason: "Absent from the authorized source projection" }]);
  assert.equal(service.readDraft(actor, { draftId: draft.id }).status, "prepared");
  clock.set(time("09:06"));
  service.importPlatform(platformProfile, snapshot([fact("north", { revision: 2, observedAt: clock.now(),
    fields: { status: "ready", nextStep: "Read the synthetic instruction" } })], clock.now()));
  assert.equal(service.readDraft(actor, { draftId: draft.id }).status, "stale");
  const refreshed = service.prepareDraft(actor, { caseId: item.id, expectedRevision: 1, key: "draft-2", fields: ["nextStep"] });
  assert.equal(refreshed.sourceRevision, 2);
  assert.equal(refreshed.missing.length, 0);
  assert.throws(() => service.readDraft(service.launch("desk-west"), { draftId: draft.id }), { code: "not_found" });
});
