import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { DomainError, requireThat } from "./model.ts";
import type { Actor, WorkCase } from "./model.ts";
import { Harness } from "./harness.ts";
import { stableId } from "./service.ts";

const stylesheet = readFileSync(new URL("./dashboard.css", import.meta.url), "utf8");
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
const cookieName = "agency_operator";
const caseStates = ["active", "waiting", "verifying", "overdue", "closed"];
const labels: Record<string, string> = { active: "Open", waiting: "Waiting", verifying: "Verifying", overdue: "Overdue", closed: "Closed" };
const securityStatus: Record<string, number> = {
  not_found: 404, binding_unavailable: 403, invalid_input: 400, invalid_cursor: 400,
  stale_revision: 409, invalid_state: 409, stale_rule: 409, invalid_rule_evidence: 409, invalid_rule_scope: 409,
};
const safe = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const field = (name: string, label: string, value: string, type = "text") =>
  `<label>${safe(label)}<input name="${safe(name)}" type="${type}" value="${safe(value)}"></label>`;
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${safe(name)}" value="${safe(value)}">`;
const when = (at: string) => `<time datetime="${safe(at)}">${safe(at.slice(0, 16).replace("T", " "))} UTC</time>`;
const caseLink = (id: string, title: string) => `<a href="/case?id=${safe(encodeURIComponent(id))}">${safe(title)}</a>`;
function list<T>(items: T[], render: (item: T) => string, empty: string) {
  return items.length ? `<ul class="items">${items.map(item => `<li>${render(item)}</li>`).join("")}</ul>`
    : `<p class="muted">${safe(empty)}</p>`;
}
function layout(title: string, synthetic: boolean, body: string, signedIn = true) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title)} · Agency Operations</title><link rel="stylesheet" href="/style.css"></head>
<body><a class="skip" href="#main">Skip to content</a><header><div class="frame header">
<strong>Agency Operations</strong><span class="mode">${synthetic ? "Synthetic demo" : "Operator workspace"}</span>
${signedIn ? '<nav aria-label="Operations"><a href="/">Cases</a><a href="/queues">Queues</a><a href="/daily">Daily review</a><a href="/health">Health</a></nav>' : ""}
</div></header><main class="frame" id="main" tabindex="-1"><h1>${safe(title)}</h1>${body}</main></body></html>`;
}
function login(synthetic: boolean, invalid = false) {
  return layout("Operator sign-in", synthetic, `<form action="/login" method="post" class="signin">
  ${invalid ? '<p role="alert">The access code was rejected.</p>' : ""}
  <label>Access code<input name="token" type="password" autocomplete="current-password" required maxlength="256"></label>
  <button>Sign in</button></form>`, false);
}
function asCaseRow(item: WorkCase, at: string) {
  const overdue = item.state !== "closed" && item.effectiveCheckAt <= at;
  return `<article class="case"><div><h2>${caseLink(item.id, item.goal)}</h2>
    <p class="meta">${safe(item.agency)} · ${safe(item.owner)}</p><p>${safe(item.nextAction)}</p></div>
    <div class="case-status"><span class="state ${overdue ? "late" : ""}">${safe(labels[item.state])}${overdue ? " · overdue" : ""}</span>
    ${item.state === "closed" ? "" : when(item.effectiveCheckAt)}</div></article>`;
}
function casesView(work: Harness, actor: Actor, query: URLSearchParams) {
  const filter = { search: query.get("search") || undefined, agency: query.get("agency") || undefined,
    owner: query.get("owner") || undefined, state: query.get("state") || undefined, cursor: query.get("cursor") || undefined };
  const current = work.listCases(actor, filter);
  const at = work.health(actor).at;
  const stateOptions = caseStates.map(state => `<option value="${state}"${filter.state === state ? " selected" : ""}>${labels[state]}</option>`).join("");
  const more = new URLSearchParams(query);
  if (current.nextCursor) more.set("cursor", current.nextCursor);
  return `<form class="filters" action="/">
    ${field("search", "Search goals", filter.search ?? "")}
    ${field("agency", "Agency", filter.agency ?? "")}${field("owner", "Owner", filter.owner ?? "")}
    <label>Status<select name="state"><option value="">All statuses</option>${stateOptions}</select></label>
    <button>Apply</button><a href="/">Clear filters</a></form>
    ${list(current.items, item => asCaseRow(item, at), "No cases match these filters.")}
    ${current.nextCursor ? `<p><a href="/?${safe(more.toString())}">Next page</a></p>` : ""}`;
}
function detailsView(work: Harness, actor: Actor, id: string, cursor?: string) {
  const { item, tasks, timeline } = work.caseDetails(actor, id, { cursor });
  const issues = work.caseIssues(actor, id);
  const next = new URLSearchParams({ id, cursor: timeline.nextCursor ?? "" });
  return {
    title: item.goal,
    body: `<p><a href="/">Back to cases</a></p><dl class="facts">
      <div><dt>Status</dt><dd>${safe(labels[item.state])}</dd></div>
      <div><dt>Agency and owner</dt><dd>${safe(item.agency)} · ${safe(item.owner)}</dd></div>
      <div><dt>Business reference</dt><dd>${safe(item.businessRef ?? "Unresolved")}</dd></div>
      <div><dt>Waiting on</dt><dd>${safe(item.waitingParty)}</dd></div>
      <div><dt>Next action</dt><dd>${safe(item.nextAction)}</dd></div>
      <div><dt>Next check</dt><dd>${item.state === "closed" ? "Case closed" : when(item.effectiveCheckAt)}</dd></div>
      </dl>
      ${item.resolution ? `<section><h2>Resolution</h2><p>${safe(item.resolution)}</p><p>${safe(item.evidenceRefs?.join(", "))}</p></section>` : ""}
      <section><h2>Handoffs</h2>${list(tasks, task => `<strong>${safe(task.objective)}</strong>
        <p>${safe(task.assignee)} · ${safe(task.state)} · ${when(task.dueAt)}</p>
        <p>${safe(task.acceptance)}</p>${task.results.at(-1) ? `<p>${safe(task.results.at(-1)!.result)}</p>` : ""}`, "No handoffs.")}</section>
      <section><h2>Product issues</h2>${list(issues, issue => `<strong>${safe(issue.state)}</strong>
        <p>${safe(issue.id)} · ${when(issue.nextCheck)}</p>`, "No linked product issues.")}</section>
      <section><h2>Timeline</h2>${list(timeline.items, entry => `<strong>${safe(entry.action.replaceAll("_", " "))}</strong>
        <p>${when(entry.at)} · ${safe(entry.actor)}</p><p>${safe(entry.reason)}</p>`, "No activity.")}
        ${timeline.nextCursor ? `<p><a href="/case?${safe(next.toString())}">More timeline entries</a></p>` : ""}</section>`,
  };
}
function queuesView(work: Harness, actor: Actor) {
  const queues = work.operatorQueues(actor);
  const rules = work.pendingRuleReviews(actor);
  const cards = (tasks: (typeof queues)["unclaimed"], empty: string) => list(tasks, task => `
    <strong>${caseLink(task.caseId, task.objective)}</strong>
    <p>${safe(task.state === "returned" ? task.requester : task.assignee)} · ${when(task.dueAt)}</p>`, empty);
  return `<div class="columns"><section><h2>Unclaimed tasks</h2>${cards(queues.unclaimed, "No unclaimed tasks.")}</section>
    <section><h2>Returned for owner review</h2>${cards(queues.returned, "No returned results.")}</section>
    <section><h2>Independent retests</h2>${list(queues.retests, issue => `<strong>${safe(issue.brief?.scenario)}</strong>
      <p>Build ${safe(issue.submissions.at(-1)?.build)} · ${when(issue.nextCheck)}</p><p>${safe(issue.affectedRole)} test identity</p>`,
      "No builds waiting for a retest.")}</section>
    <section><h2>Signals awaiting triage</h2>${list(queues.signals, signal =>
      `<p>${caseLink(signal.caseId, signal.goal)} · ${safe(signal.impact)}</p><p>${safe(signal.actual)}</p>`, "No ungrouped signals.")}</section>
    <section class="full"><h2>Pending rule reviews</h2>${list(rules, rule =>
      `<strong>${safe(rule.topic)} · Version ${rule.version}</strong>
      <p>${safe(rule.scope.kind)} · ${safe(rule.rationale)}</p>
      <p>${safe(rule.procedure.join(" · "))}</p><p>Exceptions · ${safe(rule.exceptions.join(" · "))}</p>
      <p>Evidence · ${safe(rule.evidenceRefs.join(", "))}</p>
      <form class="rule" action="/rule-review" method="post">
      ${hidden("id", rule.id)}${hidden("revision", rule.revision)}
      <label>Review reason<input name="reason" required maxlength="2000"></label>
      <button name="decision" value="approve">Approve</button><button name="decision" value="reject" class="secondary">Reject</button></form>`,
      "No candidate rules.")}</section></div>`;
}
function dailyView(work: Harness, actor: Actor, query: URLSearchParams) {
  const date = query.get("date") || work.health(actor).at.slice(0, 10);
  const timeZone = query.get("timeZone") || "UTC";
  const report = work.dailyReport(actor, { date, timeZone });
  const metric = (name: string, value: number) => `<div><dt>${safe(name)}</dt><dd>${value}</dd></div>`;
  return `<form class="filters" action="/daily">${field("date", "Report date", date, "date")}
    ${field("timeZone", "Time zone", timeZone)}<button>Load report</button></form>
    <dl class="facts">${metric("New signals", report.newSignals.signals)}${metric("Affected agencies", report.newSignals.agencies)}
      ${metric("Affected cases", report.newSignals.cases)}${metric("Awaiting build", report.awaitingBuild)}
      ${metric("Awaiting retest", report.awaitingRetest)}${metric("Verified fixes", report.verifiedFixes)}
      ${metric("Ungrouped carry-over", report.ungroupedCarryOver.signals)}</dl>
    <section><h2>Overdue commitments</h2>${list([...report.casesOverdue, ...report.tasksOverdue], entry =>
      `${caseLink("caseId" in entry ? entry.caseId : entry.id, "nextAction" in entry ? entry.nextAction : "Task deadline")}
      <p>${safe(entry.owner)} · ${when(entry.dueAt)}</p>`, "No overdue commitments.")}</section>
    <section><h2>Product review</h2>${list(report.issues, issue => `<strong>${issue.brief ? "Approved brief" : "Draft finding"}</strong>
      <p>${safe(issue.state)} · ${safe(issue.severity)} · ${issue.counts.agencies} agencies · ${issue.counts.cases} cases
      ${issue.carryOver ? " · carry-over" : ""} · ${issue.recurrence} recurrences</p>
      <p>${safe(issue.brief?.scenario ?? issue.id)}</p>`, "No unresolved issues or verified fixes for this date.")}</section>`;
}
function healthView(work: Harness, actor: Actor) {
  const health = work.health(actor);
  return `<section><h2>Scheduler</h2>${health.scheduler
    ? `<p>Last successful scan ${when(health.scheduler.at)}${Date.parse(health.at) - Date.parse(health.scheduler.at) > 60_000 ? " · stale" : ""}</p><p>${health.scheduler.dueCases} due cases · ${health.scheduler.dueTasks} due tasks</p>`
    : '<p class="muted">Waiting for the first successful scan.</p>'}</section>
    <section><h2>Read-only sources</h2>${list(health.sources, source => `
      <strong>${safe(source.provider)} · ${source.status === "degraded" ? "Degraded" : "Current"}</strong>
      <p>${source.lastSuccess ? `Last successful read ${when(source.lastSuccess)}` : "No successful observation"}${source.reason ? ` · ${safe(source.reason)}` : ""}</p>`,
    "No source snapshots have been imported.")}</section>`;
}
function authenticated(supplied: string | undefined, expected: string) {
  const left = Buffer.from(supplied ?? "");
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function formBody(req: IncomingMessage) {
  requireThat(req.headers["content-type"]?.split(";")[0] === "application/x-www-form-urlencoded", "invalid_input");
  requireThat(Number(req.headers["content-length"]) <= 8192 || req.headers["content-length"] === undefined, "invalid_input");
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    length += buffer.length;
    requireThat(length <= 8192, "invalid_input");
    chunks.push(buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

export async function startDashboard(options: {
  work: Harness; actor: Actor; synthetic: boolean; port?: number; token?: string;
}) {
  const { work, actor, synthetic } = options;
  requireThat(work.profile(actor).role === "operations", "not_found");
  const token = options.token ?? randomBytes(24).toString("base64url");
  const session = randomBytes(32).toString("base64url");
  let origin: string;
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (req, res) => {
    const reply = (status: number, body: string, extra?: Record<string, string>) => {
      res.writeHead(status, { ...headers, "Content-Type": "text/html; charset=utf-8", ...extra });
      res.end(body);
    };
    const fail = (status: number, body: string) => reply(status, layout("Request unavailable", synthetic, `<p role="alert">${safe(body)}</p>`));
    try {
      if (req.headers.host !== new URL(origin).host || !req.url?.startsWith("/") || req.url.startsWith("//")) {
        return fail(400, "Invalid request address.");
      }
      const { pathname, searchParams } = new URL(req.url, origin);
      if (req.method === "GET" && pathname === "/style.css") {
        return reply(200, stylesheet, { "Content-Type": "text/css; charset=utf-8" });
      }
      if (req.method === "POST" && req.headers.origin !== origin) return fail(403, "The request origin was rejected.");
      const cookie = (req.headers.cookie ?? "").split("; ").find(value => value.startsWith(`${cookieName}=`));
      if (req.method === "POST" && pathname === "/login") {
        const fields = await formBody(req);
        if (!authenticated(fields.get("token") ?? undefined, token)) return reply(401, login(synthetic, true));
        return reply(303, "", { Location: "/", "Set-Cookie": `${cookieName}=${session}; Path=/; HttpOnly; SameSite=Strict` });
      }
      if (!authenticated(cookie?.slice(cookieName.length + 1), session)) return reply(401, login(synthetic));
      requireThat(work.profile(actor).role === "operations", "not_found");
      if (req.method === "POST" && pathname === "/rule-review") {
        const fields = await formBody(req);
        const decision = fields.get("decision");
        requireThat(decision === "approve" || decision === "reject", "invalid_input");
        const id = fields.get("id");
        const rev = Number(fields.get("revision"));
        work.reviewRule(actor, { ruleId: id, expectedRevision: rev, decision, reason: fields.get("reason"),
          key: stableId("dashboard-review", String(id), rev) });
        return reply(303, "", { Location: "/queues" });
      }
      if (req.method !== "GET") return fail(405, "This request method is unavailable.");
      switch (pathname) {
        case "/": return reply(200, layout("Cases", synthetic, casesView(work, actor, searchParams)));
        case "/case": {
          const id = searchParams.get("id");
          requireThat(id, "not_found");
          const detail = detailsView(work, actor, id, searchParams.get("cursor") ?? undefined);
          return reply(200, layout(detail.title, synthetic, detail.body));
        }
        case "/queues": return reply(200, layout("Review queues", synthetic, queuesView(work, actor)));
        case "/daily": return reply(200, layout("Daily review", synthetic, dailyView(work, actor, searchParams)));
        case "/health": return reply(200, layout("Source and scheduler health", synthetic, healthView(work, actor)));
        default: return fail(404, "The page was unavailable.");
      }
    } catch (error) {
      const status = error instanceof DomainError ? (securityStatus[error.code] ?? 400) : 500;
      return fail(status, status === 409 ? "Work changed. Reload the queue to review the current record."
        : status === 500 ? "The local service failed." : "The request could not be completed.");
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (address && typeof address !== "string") {
        origin = `http://127.0.0.1:${address.port}`;
        resolve();
      } else reject(new Error("dashboard_unavailable"));
    });
  });
  return { origin: origin!, token, close: () => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeIdleConnections();
  }) };
}
