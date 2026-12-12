import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startDashboard } from "../src/dashboard.ts";
import { seedDemo } from "../src/demo.ts";
import { Harness } from "../src/harness.ts";
import { fixtureClock, openInput, projection } from "../src/synthetic.ts";

test("A23 loopback authentication, origin, literal HTML text, queues and revisioned review", async t => {
  const dir = mkdtempSync(join(tmpdir(), "agency-dashboard-"));
  const clock = fixtureClock();
  const work = new Harness(join(dir, "demo.sqlite"), { clock });
  t.after(() => { work.close(); rmSync(dir, { recursive: true, force: true }); });
  seedDemo(work, clock.now());
  const desk = work.launch("desk-north");
  const maliciousMarkup = '<strong id="fixture-text">Synthetic literal HTML</strong>';
  work.recordIntake(projection("north", { event: "43" }));
  const item = work.openCase(desk, openInput("north", {
    key: "html-fixture", source: { provider: "fictional-channel", event: "43", revision: 1 }, goal: maliciousMarkup,
  }));
  work.scan();
  await assert.rejects(startDashboard({ work, actor: desk, synthetic: true }), { code: "not_found" });
  const actor = work.launch("operator");
  const site = await startDashboard({ work, actor, synthetic: true });
  try {
    assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const post = (path: string, attrs: Record<string, string>, origin = site.origin, cookie?: string) =>
      fetch(site.origin + path, {
        method: "POST", redirect: "manual", body: new URLSearchParams(attrs),
        headers: { origin, ...(cookie ? { cookie } : {}) },
      });
    assert.equal((await fetch(site.origin + "/queues")).status, 401);
    assert.equal((await post("/login", { token: "invalid-synthetic-code" })).status, 401);
    const login = await post("/login", { token: site.token });
    assert.equal(login.status, 303);
    const session = login.headers.get("set-cookie")!;
    assert.match(session, /HttpOnly; SameSite=Strict/);
    const cookie = session.split(";")[0];
    const get = (path: string) => fetch(site.origin + path, { headers: { cookie } });
    const cases = await get("/");
    assert.equal(cases.status, 200);
    assert.match(cases.headers.get("content-security-policy")!, /default-src 'none'/);
    assert.equal(cases.headers.get("referrer-policy"), "same-origin");
    assert.match(await cases.text(), /Synthetic demo/);
    const overview = await get("/?state=overdue");
    assert.match(await overview.text(), /Find the next application step/);
    const filtered = await get("/?agency=fictional-west&state=waiting");
    const filteredText = await filtered.text();
    assert.match(filteredText, /Confirm the required document/);
    assert(!filteredText.includes("Find the next application step"));
    const detail = await (await get(`/case?id=${item.id}`)).text();
    assert(!detail.includes(maliciousMarkup));
    assert.match(detail, /&lt;strong id=&quot;fixture-text&quot;&gt;Synthetic literal HTML&lt;\/strong&gt;/);
    const queues = await (await get("/queues")).text();
    for (const title of ["Unclaimed tasks", "Returned for owner review", "Independent retests", "Pending rule reviews"]) {
      assert(queues.includes(title));
    }
    const report = await (await get("/daily")).text();
    assert(report.includes("Draft finding") && report.includes("Approved brief"));
    assert.match(await (await get("/health")).text(), /Degraded/);
    const rule = work.pendingRuleReviews(actor)[0];
    const review = { id: rule.id, revision: String(rule.revision), reason: "Checked the synthetic scope", decision: "approve" };
    assert.equal((await post("/rule-review", review, "https://example.invalid", cookie)).status, 403);
    assert.equal((await post("/rule-review", review)).status, 401);
    assert.equal(work.pendingRuleReviews(actor).length, 1);
    assert.equal((await post("/rule-review", review, site.origin, cookie)).status, 303);
    assert.equal(work.pendingRuleReviews(actor).length, 0);
    assert.equal(work.workContext(desk).rules.length, 1);
  } finally { await site.close(); }
});
