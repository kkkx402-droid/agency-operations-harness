import { z } from "zod";
import { DomainError, evidence, instant, note, receipt, ref, requireThat, update, version } from "./model.ts";
import type { Actor, Binding, Notice, Task, WorkCase } from "./model.ts";
import { IntakeService } from "./intake.ts";
import { pageInput, parse, stableId } from "./service.ts";

const identityClass = z.enum(["partner", "operator"]);
const classification = z.enum(["navigation", "information", "authorization", "integration", "workflow", "policy", "incident", "unresolved"]);
const briefSchema = z.strictObject({
  scenario: note, reproduction: z.array(note).min(1).max(10), expected: note,
  workaround: note.nullable(), acceptance: z.array(note).min(1).max(10),
});
const probeSchema = z.strictObject({
  identity: identityClass, fixtureIdentity: ref, observed: note, evidenceRef: ref, pass: z.boolean(),
});
const scopedIssue = { ...update, issueId: ref };
export const productInputs = {
  flag_issue: z.strictObject({
    ...receipt, caseId: ref, journey: ref, step: ref, goal: note, actual: note, expected: note, affectedRole: identityClass,
    impact: z.enum(["normal", "urgent"]), workaround: note.optional(), evidenceRef: ref,
  }),
  triage_issue: z.strictObject({
    ...receipt, issueId: ref.optional(), expectedRevision: version.optional(), signals: evidence,
    moves: z.array(z.strictObject({ issueId: ref, expectedRevision: version })).max(20).default([]),
    classification, cause: ref, nextCheck: instant, recurrenceOf: ref.optional(),
    dispositions: z.enum(["investigate", "intentional", "policy", "insufficient"]).default("investigate"), reason: note,
  }),
  route_issue: z.strictObject({ ...scopedIssue, assignee: ref, brief: briefSchema, nextCheck: instant }),
  deliver_fix: z.strictObject({ ...scopedIssue, build: ref, testRefs: evidence, limitations: note, nextCheck: instant }),
  verify_fix: z.strictObject({
    ...scopedIssue, build: ref, environment: ref, probes: z.tuple([probeSchema, probeSchema]),
    failedStep: ref.optional(), nextCheck: instant,
  }),
  daily_report: z.strictObject({ date: z.iso.date(), timeZone: note }),
};

interface Signal extends Omit<z.infer<typeof productInputs.flag_issue>, "key"> {
  id: string; agency: string; desk: string; at: string;
}
type IssueState = "triage" | "investigating" | "engineering" | "retest" | "verified" | "disposed";
interface Brief extends z.infer<typeof briefSchema> {
  reviewedAt: string; affectedRole: z.infer<typeof identityClass>;
  counts: { agencies: number; cases: number; signals: number };
}
interface Submission {
  build: string; testRefs: string[]; limitations: string; engineer: string; at: string;
  retest?: { qa: string; environment: string; probes: z.infer<typeof productInputs.verify_fix>["probes"];
    failedStep?: string; at: string; passed: boolean };
}
interface Issue {
  id: string; grouping: string; journey: string; step: string; affectedRole: z.infer<typeof identityClass>;
  classification: z.infer<typeof classification>; cause: string; owner: string; signalIds: string[];
  severity: "urgent" | "normal"; state: IssueState; recurrenceOf?: string;
  nextCheck: string; revision: number; at: string;
  disposition?: string; assignee?: string; brief?: Brief; submissions: Submission[];
}

export class ProductService extends IntakeService {
  private issue(id: string) {
    return this.store.record<Issue>("SELECT value FROM issue WHERE id=?", id);
  }
  private onlyIssue(id: string): Issue {
    const issue = this.issue(id);
    requireThat(issue, "not_found");
    return issue;
  }
  private privateSignals(ids: readonly string[]): Signal[] {
    return ids.map(id => {
      const signal = this.store.record<Signal>("SELECT value FROM signal WHERE id=?", id);
      requireThat(signal, "not_found");
      return signal;
    });
  }
  private operatedIssue(binding: Binding, id: string) {
    const issue = this.onlyIssue(id);
    requireThat(issue.owner === binding.principal, "not_found");
    return issue;
  }
  private summary(issue: Issue) {
    return { id: issue.id, state: issue.state, revision: issue.revision, severity: issue.severity,
      nextCheck: issue.nextCheck, affectedRole: issue.affectedRole, brief: issue.brief };
  }
  private developmentView(issue: Issue) {
    return { ...this.summary(issue), submissions: issue.submissions.map(({ engineer: _engineer, retest, ...submission }) => ({
      ...submission, retest: retest && {
        passed: retest.passed, environment: retest.environment, probes: retest.probes, failedStep: retest.failedStep, at: retest.at,
      },
    })) };
  }
  private saveIssue(next: Issue, actor: string, action: string, key: string, reason: string, refs: string[] = []) {
    const oldRevision = next.revision;
    const updated = { ...next, revision: oldRevision + 1 };
    const value = JSON.stringify(updated);
    this.store.run("INSERT INTO issue VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value", next.id, value);
    this.store.run("INSERT INTO issue_history VALUES (?, ?, ?)", next.id, this.now(), value);
    this.audit(actor, next.id, action, key, reason, { oldRevision, newRevision: updated.revision }, refs);
    return updated;
  }
  flagIssue(actor: Actor, raw: unknown) {
    const input = parse(productInputs.flag_issue, raw);
    return this.mutate(actor, ["agency"], "flag_issue", input, binding => {
      this.ownedCase(binding, input.caseId);
      this.caseEvidence(input.caseId, [input.evidenceRef]);
    }, binding => {
      const item = this.ownedCase(binding, input.caseId);
      const { key, ...fields } = input;
      const signal: Signal = { ...fields, id: this.newId(), at: this.now(), agency: item.agency, desk: actor.principal };
      this.store.run("INSERT INTO signal VALUES (?, ?, NULL, ?)", signal.id, item.id, JSON.stringify(signal));
      this.audit(actor.principal, item.id, "flag_issue", key, "product_signal", undefined, [signal.id, input.evidenceRef]);
      if (input.impact === "urgent") {
        for (const operator of this.enabledRole("operations")) this.notify(operator.principal, "issue", signal.id, "urgent_signal", "1");
      }
      return { signalId: signal.id, accepted: true };
    });
  }
  triageIssue(actor: Actor, raw: unknown) {
    const input = parse(productInputs.triage_issue, raw);
    return this.mutate(actor, ["operations"], "triage_issue", input, binding => {
      this.privateSignals(input.signals);
      if (input.issueId) this.operatedIssue(binding, input.issueId);
      if (input.recurrenceOf) this.operatedIssue(binding, input.recurrenceOf);
      for (const move of input.moves) this.operatedIssue(binding, move.issueId);
    }, binding => {
      requireThat(input.nextCheck >= this.now() && Boolean(input.issueId) === Boolean(input.expectedRevision), "invalid_input");
      requireThat(new Set(input.signals).size === input.signals.length, "invalid_input");
      const signals = this.privateSignals(input.signals);
      const { journey, step, affectedRole } = signals[0];
      requireThat(signals.every(signal => signal.journey === journey && signal.step === step &&
        signal.affectedRole === affectedRole), "different_journey");
      const grouping = stableId("grouping", journey, step, affectedRole, input.classification, input.cause);
      const previous = input.issueId ? this.operatedIssue(binding, input.issueId) : undefined;
      const recurrence = input.recurrenceOf ? this.operatedIssue(binding, input.recurrenceOf)
        : !previous ? this.store.record<Issue>(`SELECT value FROM issue WHERE json_extract(value, '$.grouping')=?
          AND json_extract(value, '$.state')='verified' ORDER BY rowid DESC LIMIT 1`, grouping) : undefined;
      if (previous) {
        this.checkRevision(previous, input.expectedRevision!);
        requireThat(["triage", "investigating"].includes(previous.state), "invalid_state");
        requireThat(previous.grouping === grouping || previous.signalIds.every(id => input.signals.includes(id)), "different_cause");
      }
      if (recurrence) requireThat(recurrence.state === "verified" && recurrence.grouping === grouping, "invalid_recurrence");
      const moves = new Map(input.moves.map(move => [move.issueId, move.expectedRevision]));
      const touched = new Map<string, Issue>();
      for (const signal of signals) {
        const assigned = this.store.one("SELECT issue_id FROM signal WHERE id=?", signal.id)?.issue_id;
        if (typeof assigned !== "string" || assigned === previous?.id) continue;
        const origin = this.operatedIssue(binding, assigned);
        const oldRevision = moves.get(assigned);
        requireThat(oldRevision, "signal_already_grouped");
        this.checkRevision(origin, oldRevision);
        requireThat(["triage", "investigating"].includes(origin.state), "invalid_state");
        touched.set(origin.id, origin);
      }
      requireThat(touched.size === moves.size, "invalid_input");
      for (const origin of touched.values()) {
        const retained = origin.signalIds.filter(id => !input.signals.includes(id));
        this.saveIssue({
          ...origin, signalIds: retained, state: retained.length ? origin.state : "disposed",
          severity: this.privateSignals(retained).some(signal => signal.impact === "urgent") ? "urgent" : "normal",
          disposition: retained.length ? origin.disposition : "regrouped",
        }, actor.principal, "regroup", input.key, input.reason);
      }
      const signalIds = [...new Set([...(previous?.signalIds ?? []), ...input.signals])];
      const allSignals = this.privateSignals(signalIds);
      const state: IssueState = input.dispositions === "investigate"
        ? input.classification === "unresolved" ? "triage" : "investigating"
        : "disposed";
      const issue: Issue = {
        id: previous?.id ?? this.newId(), grouping, journey, step, affectedRole, signalIds,
        cause: input.cause, classification: input.classification, owner: actor.principal,
        severity: allSignals.some(signal => signal.impact === "urgent") ? "urgent" : "normal",
        state, revision: previous?.revision ?? 0, nextCheck: input.nextCheck, at: previous?.at ?? this.now(),
        recurrenceOf: recurrence?.id ?? previous?.recurrenceOf, submissions: [],
        disposition: state === "disposed" ? input.dispositions : undefined,
      };
      const saved = this.saveIssue(issue, actor.principal, "triage", input.key, input.reason, signalIds);
      for (const id of signalIds) this.store.run("UPDATE signal SET issue_id=? WHERE id=?", saved.id, id);
      return saved;
    });
  }
  private counts(signals: Signal[]) {
    return { agencies: new Set(signals.map(item => item.agency)).size,
      cases: new Set(signals.map(item => item.caseId)).size, signals: signals.length };
  }
  private redactCheck(values: unknown, issue: Issue) {
    const signals = this.privateSignals(issue.signalIds);
    const text = JSON.stringify(values).toLowerCase();
    const forbidden = signals.flatMap(signal => {
      const item = this.caseRecord(signal.caseId)!;
      return [signal.id, signal.evidenceRef, item.id, item.owner, item.agency, item.conversation, item.businessRef];
    });
    requireThat(!forbidden.some(value => value && value.length >= 4 && text.includes(value.toLowerCase())) &&
      !/(?:https?:\/\/|file:\/\/|\/users\/|\/home\/|sk-proj-|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.test(text),
    "unredacted_brief");
  }
  routeIssue(actor: Actor, raw: unknown) {
    const input = parse(productInputs.route_issue, raw);
    return this.mutate(actor, ["operations"], "route_issue", input,
      binding => { this.operatedIssue(binding, input.issueId); }, binding => {
        const issue = this.operatedIssue(binding, input.issueId);
        this.checkRevision(issue, input.expectedRevision);
        requireThat(issue.state === "investigating" && input.nextCheck >= this.now(), "invalid_state");
        const assignee = this.binding(input.assignee);
        requireThat(assignee?.enabled && assignee.role === "engineering", "not_found");
        this.redactCheck(input.brief, issue);
        const brief: Brief = { ...input.brief, counts: this.counts(this.privateSignals(issue.signalIds)),
          reviewedAt: this.now(), affectedRole: issue.affectedRole };
        const saved = this.saveIssue({ ...issue, brief, assignee: assignee.principal, state: "engineering", nextCheck: input.nextCheck },
          actor.principal, "route", input.key, "redacted_brief_reviewed");
        this.notify(assignee.principal, "issue", issue.id, "engineering_ready", String(saved.revision));
        return saved;
      });
  }
  private released(binding: Binding, id: string) {
    const issue = this.onlyIssue(id);
    requireThat(issue.brief && (binding.role === "experience" || issue.assignee === binding.principal), "not_found");
    return issue;
  }
  deliverFix(actor: Actor, raw: unknown) {
    const input = parse(productInputs.deliver_fix, raw);
    return this.mutate(actor, ["engineering"], "deliver_fix", input,
      binding => { this.released(binding, input.issueId); }, binding => {
        const issue = this.released(binding, input.issueId);
        this.checkRevision(issue, input.expectedRevision);
        requireThat(issue.state === "engineering" && input.nextCheck >= this.now(), "invalid_state");
        requireThat(!issue.submissions.some(run => run.build === input.build), "build_already_tested");
        this.redactCheck([input.build, input.testRefs, input.limitations], issue);
        const submission: Submission = { build: input.build, testRefs: input.testRefs,
          limitations: input.limitations, engineer: actor.principal, at: this.now() };
        const saved = this.saveIssue({ ...issue, state: "retest", submissions: [...issue.submissions, submission],
          nextCheck: input.nextCheck }, actor.principal, "deliver", input.key, "independent_test_required", input.testRefs);
        for (const qa of this.enabledRole("experience")) this.notify(qa.principal, "issue", issue.id, "retest_ready", String(saved.revision));
        return this.developmentView(saved);
      });
  }
  verifyFix(actor: Actor, raw: unknown) {
    const input = parse(productInputs.verify_fix, raw);
    return this.mutate(actor, ["experience"], "verify_fix", input,
      binding => { this.released(binding, input.issueId); }, binding => {
        const issue = this.released(binding, input.issueId);
        this.checkRevision(issue, input.expectedRevision);
        const latest = issue.submissions.at(-1);
        requireThat(issue.state === "retest" && latest && latest.engineer !== actor.principal &&
          issue.owner !== actor.principal && input.nextCheck >= this.now(), "invalid_state");
        requireThat(latest.build === input.build, "wrong_build");
        const [affected, comparison] = input.probes;
        requireThat(affected.identity === issue.affectedRole && comparison.identity !== affected.identity &&
          affected.fixtureIdentity !== comparison.fixtureIdentity && affected.evidenceRef !== comparison.evidenceRef &&
          !input.probes.some(probe => latest.testRefs.includes(probe.evidenceRef)), "invalid_retest");
        const passed = input.probes.every(probe => probe.pass);
        requireThat(passed ? !input.failedStep : input.failedStep, "invalid_retest");
        this.redactCheck([input.probes, input.environment, input.failedStep], issue);
        const retest = { qa: actor.principal, environment: input.environment, probes: input.probes,
          failedStep: input.failedStep, at: this.now(), passed };
        const saved = this.saveIssue({ ...issue, state: passed ? "verified" : "engineering",
          nextCheck: input.nextCheck, submissions: [...issue.submissions.slice(0, -1), { ...latest, retest }] },
        actor.principal, passed ? "verify_fix" : "reject_fix", input.key, input.failedStep ?? "passed_both_views",
        input.probes.map(probe => probe.evidenceRef));
        if (passed) {
          for (const desk of new Set(this.privateSignals(issue.signalIds).map(signal => signal.desk))) {
            this.notify(desk, "issue", issue.id, "fix_verified", String(saved.revision));
          }
        } else this.notify(issue.assignee!, "issue", issue.id, "retest_failed", String(saved.revision));
        return this.developmentView(saved);
      });
  }
  listIssues(actor: Actor, raw: unknown = {}) {
    const input = parse(pageInput, raw);
    return this.store.read(() => {
      const binding = this.authorized(actor, ["operations", "engineering", "experience", "agency"]);
      const page = this.page(binding, "issues", input, (after, limit) => {
        const filter = {
          operations: "1=1",
          engineering: "json_extract(value, '$.assignee')=?",
          experience: "json_extract(value, '$.brief') IS NOT NULL",
          agency: "id IN (SELECT issue_id FROM signal JOIN case_record ON case_record.id=signal.case_id WHERE case_record.owner=?)",
        } as const;
        requireThat(binding.role in filter, "not_found");
        const role = binding.role as keyof typeof filter;
        const scope = role === "engineering" || role === "agency" ? [binding.principal] : [];
        return this.store.records<Issue>(`SELECT value FROM issue WHERE id>? AND ${filter[role]} ORDER BY id LIMIT ?`,
          after, ...scope, limit);
      }, issue => issue.id);
      return { ...page, items: page.items.map(issue => {
        if (binding.role === "operations") return issue;
        if (binding.role === "agency") return { id: issue.id, state: issue.state };
        return this.developmentView(issue);
      }) };
    });
  }
  caseIssues(actor: Actor, id: string) {
    return this.store.read(() => {
      this.visibleCase(this.authorized(actor, ["agency", "operations"]), id);
      return this.store.records<Issue>("SELECT value FROM issue WHERE id IN (SELECT issue_id FROM signal WHERE case_id=?) ORDER BY id LIMIT 100", id)
        .map(issue => ({ id: issue.id, state: issue.state, nextCheck: issue.nextCheck }));
    });
  }
  operatorQueues(actor: Actor) {
    return this.store.read(() => {
      this.authorized(actor, ["operations"]);
      const tasks = (state: string) => this.store.records<Task>(
        "SELECT value FROM task WHERE json_extract(value, '$.state')=? ORDER BY json_extract(value, '$.dueAt'), id LIMIT 100", state);
      const retests = this.store.records<Issue>(
        "SELECT value FROM issue WHERE json_extract(value, '$.state')='retest' ORDER BY json_extract(value, '$.nextCheck'), id LIMIT 100",
      ).map(issue => this.developmentView(issue));
      const signals = this.store.records<Signal>("SELECT value FROM signal WHERE issue_id IS NULL ORDER BY rowid LIMIT 100");
      return { unclaimed: tasks("offered"), returned: tasks("returned"), retests, signals };
    });
  }
  protected override scanAdditional(at: string) {
    const due = this.store.records<Issue>(`SELECT value FROM issue
      WHERE json_extract(value, '$.state') NOT IN ('verified','disposed') AND json_extract(value, '$.nextCheck')<=?`, at);
    for (const issue of due) this.notify(issue.owner, "issue", issue.id, "issue_due", issue.nextCheck);
  }
  protected override noticeIsCurrent(notice: Notice) {
    if (!super.noticeIsCurrent(notice)) return false;
    if (!["issue_due", "engineering_ready", "retest_ready", "retest_failed"].includes(notice.reason)) return true;
    const issue = this.issue(notice.subject);
    if (!issue) return false;
    if (notice.reason === "issue_due") return !["verified", "disposed"].includes(issue.state) && notice.occurrence === issue.nextCheck;
    return notice.occurrence === String(issue.revision);
  }
  dailyReport(actor: Actor, raw: unknown) {
    const { date, timeZone } = parse(productInputs.daily_report, raw);
    return this.store.read(() => {
      this.authorized(actor, ["operations"]);
      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
      } catch { throw new DomainError("invalid_input"); }
      const day = (at: string) => {
        const parts = new Map(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
        return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
      };
      const now = this.now();
      requireThat(date <= day(now), "invalid_input");
      const issues = new Map<string, Issue>();
      for (const entry of this.store.records<{ at: string; issue: Issue }>(
        "SELECT json_object('at', at, 'issue', json(value)) AS value FROM issue_history ORDER BY rowid",
      )) {
        if (day(entry.at) <= date) issues.set(entry.issue.id, entry.issue);
      }
      const signals = this.store.records<Signal>("SELECT value FROM signal ORDER BY rowid").filter(signal => day(signal.at) <= date);
      const grouped = new Set([...issues.values()].flatMap(issue => issue.signalIds));
      const rows = [...issues.values()].map(issue => {
        const contributing = this.privateSignals(issue.signalIds);
        return {
          ...this.summary(issue), counts: this.counts(contributing), at: issue.at,
          carryOver: day(issue.at) < date && !["verified", "disposed"].includes(issue.state),
          recurrence: [...issues.values()].filter(candidate => candidate.recurrenceOf === issue.id).length,
          verifiedToday: issue.submissions.some(submission => submission.retest?.passed && day(submission.retest.at) === date),
        };
      }).filter(issue => !["verified", "disposed"].includes(issue.state) || issue.verifiedToday || issue.recurrence > 0);
      rows.sort((a, b) => Number(b.severity === "urgent") - Number(a.severity === "urgent") ||
        b.counts.agencies - a.counts.agencies || b.recurrence - a.recurrence ||
        a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
      const overdue = (at: string) => day(at) <= date && at <= now;
      const cases = this.store.records<WorkCase>("SELECT value FROM case_record ORDER BY id")
        .filter(item => item.state !== "closed" && overdue(item.effectiveCheckAt))
        .map(item => ({ id: item.id, owner: item.owner, nextAction: item.nextAction, dueAt: item.effectiveCheckAt }));
      const overdueTasks = this.store.records<Task>("SELECT value FROM task ORDER BY id")
        .filter(task => task.state !== "accepted" && overdue(task.dueAt))
        .map(task => ({ id: task.id, caseId: task.caseId, owner: task.state === "returned" ? task.requester : task.assignee,
          dueAt: task.dueAt, state: task.state }));
      return {
        date, timeZone, newSignals: this.counts(signals.filter(signal => day(signal.at) === date)),
        ungroupedCarryOver: this.counts(signals.filter(signal => day(signal.at) < date && !grouped.has(signal.id))),
        casesOverdue: cases, tasksOverdue: overdueTasks, issues: rows,
        awaitingBuild: rows.filter(issue => issue.state === "engineering").length,
        awaitingRetest: rows.filter(issue => issue.state === "retest").length,
        verifiedFixes: rows.filter(issue => issue.verifiedToday).length,
        externalDeliveries: 0,
      };
    });
  }
}
