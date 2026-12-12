import { z } from "zod";
import { addMs, evidence, instant, note, receipt, ref, requireThat, update } from "./model.ts";
import type { Actor, Audit, Binding, Evidence } from "./model.ts";
import { ProductService } from "./product.ts";
import { parse } from "./service.ts";

const scope = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("global") }),
  z.strictObject({ kind: z.literal("agency"), agency: ref }),
  z.strictObject({ kind: z.literal("conversation"), agency: ref, conversation: ref }),
]);
export const ruleInputs = {
  propose_rule: z.strictObject({
    ...receipt, topic: ref, scope, preconditions: z.array(note).min(1).max(20), procedure: z.array(note).min(1).max(20),
    rationale: note, exceptions: z.array(note).min(1).max(20), evidenceRefs: evidence, effectiveAt: instant,
    expiresAt: instant.optional(),
  }),
  review_rule: z.strictObject({ ...update, ruleId: ref, decision: z.enum(["approve", "reject", "withdraw"]), reason: note }),
};
interface Rule extends Omit<z.infer<typeof ruleInputs.propose_rule>, "key"> {
  id: string; version: number; revision: number; author: string;
  state: "candidate" | "approved" | "active" | "rejected" | "retired" | "expired";
  reviewer?: string; activatedAt?: string;
}
const evidenceLifetime = 30 * 24 * 60 * 60_000;

export class Harness extends ProductService {
  private rule(ruleId: string) {
    const item = this.store.record<Rule>("SELECT value FROM rule WHERE id=?", ruleId);
    requireThat(item, "not_found");
    return item;
  }
  private scopeKey(scope: Rule["scope"]) {
    switch (scope.kind) {
      case "global": return "global";
      case "agency": return `agency:${scope.agency}`;
      case "conversation": return `conversation:${scope.conversation}`;
    }
  }
  private ruleEvidence(ids: readonly string[], scope: Rule["scope"]) {
    const agencies = new Set<string>();
    for (const id of ids) {
      const entry = this.store.record<Evidence>("SELECT value FROM evidence WHERE id=?", id);
      requireThat(entry && entry.kind !== "reply" && entry.observedAt <= this.now() &&
        entry.observedAt >= addMs(this.now(), -evidenceLifetime), "invalid_rule_evidence");
      const item = this.caseRecord(entry.caseId)!;
      requireThat(scope.kind === "global" || (item.agency === scope.agency &&
        (scope.kind !== "conversation" || item.conversation === scope.conversation)), "invalid_rule_scope");
      agencies.add(item.agency);
    }
    requireThat(scope.kind !== "global" || agencies.size >= 2, "invalid_rule_scope");
  }
  proposeRule(actor: Actor, raw: unknown) {
    const input = parse(ruleInputs.propose_rule, raw);
    return this.mutate(actor, ["curator"], "propose_rule", input, () => {}, () => {
      requireThat(input.effectiveAt >= this.now() && (!input.expiresAt || input.expiresAt > input.effectiveAt), "invalid_input");
      this.ruleEvidence(input.evidenceRefs, input.scope);
      const key = this.scopeKey(input.scope);
      const version = Number(this.store.one("SELECT coalesce(max(version),0) AS version FROM rule WHERE topic=? AND scope=?",
        input.topic, key)?.version) + 1;
      const { key: correlation, ...fields } = input;
      const item: Rule = { ...fields, id: this.newId(), state: "candidate", version, revision: 1, author: actor.principal };
      this.store.run("INSERT INTO rule VALUES (?, ?, ?, ?, ?)", item.id, item.topic, key, item.version, JSON.stringify(item));
      this.audit(actor.principal, item.id, "propose_rule", correlation, "candidate", { newRevision: 1 }, item.evidenceRefs);
      return item;
    });
  }
  private saveRule(item: Rule, actor: string, action: string, key: string, reason: string) {
    const updated: Rule = { ...item, revision: item.revision + 1 };
    this.store.run("UPDATE rule SET value=? WHERE id=?", JSON.stringify(updated), item.id);
    this.audit(actor, item.id, action, key, reason, { oldRevision: item.revision, newRevision: updated.revision }, item.evidenceRefs);
    return updated;
  }
  private applyRules(at: string) {
    const start = this.store.records<Rule>(`SELECT value FROM rule WHERE json_extract(value, '$.state')='approved'
      AND json_extract(value, '$.effectiveAt')<=? ORDER BY version, id`, at);
    for (const item of start) {
      const active = this.store.record<Rule>(`SELECT value FROM rule WHERE topic=? AND scope=?
        AND json_extract(value, '$.state')='active'`, item.topic, this.scopeKey(item.scope));
      if (active) this.saveRule({ ...active, state: "retired" }, "scheduler", "retire_rule", item.id, "superseded");
      this.saveRule({ ...item, state: "active", activatedAt: item.effectiveAt }, "scheduler", "activate_rule", item.id, "effective");
    }
    const end = this.store.records<Rule>(`SELECT value FROM rule WHERE json_extract(value, '$.state')='active'
      AND json_extract(value, '$.expiresAt')<=? ORDER BY id`, at);
    for (const item of end) this.saveRule({ ...item, state: "expired" }, "scheduler", "expire_rule", item.id, "expiry");
  }
  reviewRule(actor: Actor, raw: unknown) {
    const input = parse(ruleInputs.review_rule, raw);
    return this.mutate(actor, ["operations"], "review_rule", input,
      () => { this.rule(input.ruleId); }, () => {
        const now = this.now();
        const item = this.rule(input.ruleId);
        this.checkRevision(item, input.expectedRevision);
        requireThat(item.author !== actor.principal, "independent_review_required");
        if (input.decision === "withdraw") {
          requireThat(item.state === "approved" || item.state === "active", "invalid_state");
          const activatedAt = item.activatedAt ?? (item.effectiveAt <= now ? item.effectiveAt : undefined);
          if (item.state === "approved" && activatedAt) this.applyRules(now);
          return this.saveRule({ ...this.rule(item.id), state: "retired", activatedAt },
            actor.principal, "withdraw_rule", input.key, input.reason);
        }
        requireThat(item.state === "candidate", "invalid_state");
        if (input.decision === "reject") {
          return this.saveRule({ ...item, reviewer: actor.principal, state: "rejected" },
            actor.principal, "reject_rule", input.key, input.reason);
        }
        this.ruleEvidence(item.evidenceRefs, item.scope);
        const authorized = this.store.records<Rule>(`SELECT value FROM rule WHERE topic=? AND scope=?
          AND json_extract(value, '$.state') IN ('approved','active','retired','expired')`, item.topic, this.scopeKey(item.scope));
        requireThat(authorized.every(rule => rule.version < item.version && rule.effectiveAt <= item.effectiveAt), "stale_rule");
        requireThat(!item.expiresAt || item.expiresAt > now, "invalid_state");
        const approved = this.saveRule({ ...item, reviewer: actor.principal, state: "approved" },
          actor.principal, "approve_rule", input.key, input.reason);
        this.applyRules(now);
        return this.rule(approved.id);
      });
  }
  private effectiveRules(binding: Binding, at: string) {
    if (binding.role !== "agency") return [];
    const scopes = ["global", `agency:${binding.agency}`, `conversation:${binding.conversation}`];
    const candidates = this.store.records<Rule>(`SELECT value FROM rule WHERE scope IN (?,?,?)
      AND json_extract(value, '$.effectiveAt')<=? AND (json_extract(value, '$.state')='approved'
        OR json_extract(value, '$.activatedAt') IS NOT NULL)
      ORDER BY topic, scope, version DESC`, ...scopes, at);
    const newest = new Map<string, Rule>();
    for (const item of candidates) {
      const key = JSON.stringify([item.topic, this.scopeKey(item.scope)]);
      if (!newest.has(key)) newest.set(key, item);
    }
    return [...newest.values()]
      .filter(item => ["approved", "active"].includes(item.state) && (!item.expiresAt || at < item.expiresAt))
      .map(({ id, topic, scope, version, preconditions, procedure, exceptions, effectiveAt, expiresAt }) => ({
        id, topic, scope, version, preconditions, procedure, exceptions, effectiveAt, expiresAt,
      }));
  }
  override workContext(actor: Actor, raw: unknown = {}) {
    const context = super.workContext(actor, raw);
    const related = ["agency", "engineering", "operations", "experience"].includes(context.role)
      ? this.listIssues(actor) : undefined;
    const rules = this.store.read(() => this.effectiveRules(this.authorized(actor), this.now()));
    return { ...context, issues: related, rules };
  }
  protected override auditContext(actor: string): Audit["context"] {
    const binding = this.binding(actor);
    return binding && { skills: binding.skills, rules: this.effectiveRules(binding, this.now()).map(item => item.id) };
  }
  pendingRuleReviews(actor: Actor) {
    return this.store.read(() => {
      this.authorized(actor, ["operations"]);
      return this.store.records<Rule>(`SELECT value FROM rule WHERE json_extract(value, '$.state')='candidate'
        ORDER BY rowid LIMIT 100`);
    });
  }
  protected override scanAdditional(at: string) {
    super.scanAdditional(at);
    this.applyRules(at);
  }
  health(actor: Actor) {
    const scheduler = this.store.read(() => {
      this.authorized(actor, ["operations"]);
      return this.store.record<{ at: string; dueCases: number; dueTasks: number }>(
        "SELECT value FROM health WHERE id='scheduler'");
    });
    return { scheduler, sources: this.sourceHealth(actor), at: this.now() };
  }
}
