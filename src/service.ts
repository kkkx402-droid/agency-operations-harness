import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  addMs, bindingSchema, evidence, instant, note, receipt, ref, requireThat, systemClock, update, version,
} from "./model.ts";
import type { Actor, Audit, Binding, Clock, Evidence, Intake, Notice, Role, SourceRef, Task, WorkCase } from "./model.ts";
import { Store } from "./store.ts";

const source = z.strictObject({ provider: ref, event: ref, revision: version });
const next = { nextAction: note, checkAt: instant };
export const caseInputs = {
  open_case: z.strictObject({
    ...receipt, ...next, source, intent: ref, goal: note, businessRef: ref.nullable(),
    priority: z.enum(["normal", "urgent"]), previousCase: ref.optional(),
  }),
  link_event: z.strictObject({ ...update, caseId: ref, source, intent: ref }),
  follow_case: z.strictObject({
    ...update, ...next, caseId: ref, action: z.enum(["wait", "resume", "verify"]),
    reason: note, waitingParty: z.enum(["agency", "operator", "platform", "internal"]).optional(),
    expectedOutcome: note.optional(), verificationMethod: note.optional(), businessRef: ref.optional(),
  }),
  close_case: z.strictObject({ ...update, caseId: ref, resolution: note, evidenceRefs: evidence }),
  delegate: z.strictObject({
    ...update, caseId: ref, assignee: ref, objective: note, acceptance: note,
    dueAt: instant, evidenceRefs: z.array(ref).max(20), required: z.boolean(),
  }),
  claim_task: z.strictObject({ ...update, taskId: ref }),
  return_task: z.strictObject({
    ...update, taskId: ref, result: note, evidenceRefs: z.array(ref).max(20),
    unknowns: z.array(note).max(20), blocker: note.optional(), reviewAt: instant,
  }),
  review_task: z.strictObject({
    ...update, taskId: ref, decision: z.enum(["accept", "reject"]), reason: note, dueAt: instant.optional(),
  }),
  ack_notice: z.strictObject({ ...receipt, noticeId: ref, deliveryKey: ref.optional() }),
};
export const pageInput = z.strictObject({ cursor: z.string().max(2048).optional(), limit: z.number().int().min(1).max(100).default(30) });
export const caseFilter = pageInput.extend({
  search: z.string().trim().max(250).optional(), agency: ref.optional(), owner: ref.optional(),
  state: z.enum(["active", "waiting", "verifying", "closed", "overdue"]).optional(),
});
type CaseFilter = z.infer<typeof caseFilter>;
const specialists: Role[] = ["reconciliation", "experience", "curator", "operations"];
const trustedIntake = source.extend({
  agency: ref, conversation: ref, observedAt: instant, direction: z.enum(["inbound", "outbound", "system"]),
  kind: ref, attachments: z.array(ref).max(20), decision: z.enum(["pending", "review", "ignored"]),
});
const trustedEvidence = z.strictObject({
  id: ref, caseId: ref, taskId: ref.optional(), kind: z.enum(["source", "reply", "outcome"]), outcome: note.optional(), observedAt: instant,
});
type RecordPage<T> = { items: T[]; nextCursor?: string };

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  requireThat(parsed.success, "invalid_input");
  return parsed.data;
}
function normalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(normalize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${normalize(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export function stableId(namespace: string, ...parts: Array<string | number>): string {
  return `${namespace}-${createHash("sha256").update(JSON.stringify(parts)).digest("hex")}`;
}

export class CaseService {
  protected readonly store: Store;
  protected readonly clock: Clock;
  protected readonly newId: () => string;
  private readonly graceMs: number;
  private readonly sessions = new WeakSet<Actor>();
  private readonly cursorSecret = randomBytes(32);

  constructor(path: string, options: { clock?: Clock; id?: () => string; graceMs?: number } = {}) {
    this.clock = options.clock ?? systemClock;
    this.newId = options.id ?? randomUUID;
    this.graceMs = options.graceMs ?? 15 * 60_000;
    requireThat(Number.isSafeInteger(this.graceMs) && this.graceMs >= 0, "invalid_input");
    this.store = new Store(path);
  }
  close() { this.store.close(); }
  protected now() { return this.clock.now(); }

  /** Host registry operation. Session tools cannot configure or select identities. */
  configure(entries: readonly Binding[]) {
    const bindings = entries.map(item => parse(bindingSchema, item));
    const requested = new Set<string>();
    for (const binding of bindings) {
      requireThat(!requested.has(binding.principal), "ambiguous_binding");
      requested.add(binding.principal);
      const validScope = binding.role === "agency"
        ? binding.agency && binding.conversation
        : binding.agency === undefined && binding.conversation === undefined;
      requireThat(validScope, "invalid_binding");
    }
    this.store.write(() => {
      const all = this.store.records<Binding>("SELECT value FROM binding");
      const current = new Map(all.map(item => [item.principal, item]));
      for (const binding of bindings) {
        const old = current.get(binding.principal);
        if (old) {
          requireThat(old.agency === binding.agency && old.conversation === binding.conversation &&
            old.role === binding.role && old.generation <= binding.generation &&
            (old.enabled === binding.enabled || old.generation < binding.generation), "invalid_binding");
        }
        current.set(binding.principal, binding);
      }
      const conversations = [...current.values()].filter(item => item.enabled && item.conversation).map(item => item.conversation);
      requireThat(new Set(conversations).size === conversations.length, "ambiguous_binding");
      for (const binding of [...bindings].sort((a, b) => Number(a.enabled) - Number(b.enabled))) {
        this.store.run(
          "INSERT INTO binding VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, value=excluded.value",
          binding.principal, binding.conversation ?? null, Number(binding.enabled), JSON.stringify(binding),
        );
      }
    });
  }
  protected binding(principal: string): Binding | undefined {
    return this.store.record("SELECT value FROM binding WHERE id=?", principal);
  }
  protected enabledRole(role: Role): Binding[] {
    return this.store.records("SELECT value FROM binding WHERE enabled=1 AND json_extract(value, '$.role')=? ORDER BY id", role);
  }
  protected desk(conversation: string): Binding | undefined {
    return this.store.record("SELECT value FROM binding WHERE conversation=? AND enabled=1", conversation);
  }
  launch(principal: string): Actor {
    return this.store.read(() => {
      const binding = this.binding(principal);
      requireThat(binding?.enabled, "binding_unavailable");
      const actor = Object.freeze({ principal, generation: binding.generation });
      this.sessions.add(actor);
      return actor;
    });
  }
  protected authorized(actor: Actor, roles?: readonly Role[]): Binding {
    requireThat(this.sessions.has(actor), "binding_unavailable");
    const binding = this.binding(actor.principal);
    requireThat(binding?.enabled && binding.generation === actor.generation, "binding_unavailable");
    requireThat(!roles || roles.includes(binding.role), "not_found");
    return binding;
  }
  profile(actor: Actor): Binding {
    return this.store.read(() => this.authorized(actor));
  }
  protected mutate<T>(
    actor: Actor, roles: readonly Role[] | undefined, action: string, input: { key: string },
    authorizeTarget: (binding: Binding) => void, change: (binding: Binding) => T,
  ): T {
    return this.store.write(() => {
      const binding = this.authorized(actor, roles);
      authorizeTarget(binding);
      const digest = stableId("command", action, normalize(input));
      const prior = this.store.one(
        "SELECT digest, result FROM receipt WHERE principal=? AND generation=? AND key=?",
        actor.principal, actor.generation, input.key,
      );
      if (prior) {
        requireThat(prior.digest === digest, "key_conflict");
        return JSON.parse(String(prior.result)) as T;
      }
      const result = change(binding);
      this.store.run("INSERT INTO receipt VALUES (?, ?, ?, ?, ?, ?)",
        actor.principal, actor.generation, input.key, digest, JSON.stringify(result), this.now());
      return result;
    });
  }
  protected auditContext(actor: string): Audit["context"] {
    const binding = this.binding(actor);
    return binding && { skills: binding.skills, rules: [] };
  }
  protected audit(actor: string, subject: string, action: string, key: string, reason: string,
    revisions?: { oldRevision?: number; newRevision: number }, evidenceRefs: string[] = []) {
    const entry: Audit = { id: this.newId(), at: this.now(), actor, subject, action, key, reason, ...revisions, evidenceRefs, context: this.auditContext(actor) };
    this.store.run("INSERT INTO audit VALUES (?, ?, ?)", entry.id, subject, JSON.stringify(entry));
  }
  protected caseRecord(id: string): WorkCase | undefined {
    return this.store.record("SELECT value FROM case_record WHERE id=?", id);
  }
  protected ownedCase(binding: Binding, id: string): WorkCase {
    const item = this.caseRecord(id);
    requireThat(item && item.owner === binding.principal && item.conversation === binding.conversation &&
      item.agency === binding.agency, "not_found");
    return item;
  }
  protected visibleCase(binding: Binding, id: string): WorkCase {
    if (binding.role !== "operations") return this.ownedCase(binding, id);
    const item = this.caseRecord(id);
    requireThat(item, "not_found");
    return item;
  }
  protected sourceId(conversation: string, entry: SourceRef) {
    return stableId("event", entry.provider, conversation, entry.event, entry.revision);
  }
  protected intentSource(conversation: string, entry: SourceRef) {
    return stableId("source", entry.provider, conversation, entry.event);
  }
  /** Trusted intake projection. The caller provides only normalized metadata. */
  recordIntake(raw: unknown): Intake {
    const input = parse(trustedIntake, raw);
    return this.store.write(() => this.saveIntake(input));
  }
  protected saveIntake(input: z.infer<typeof trustedIntake>): Intake {
    const desk = this.desk(input.conversation);
    requireThat(desk?.agency === input.agency, "not_found");
    const id = this.sourceId(input.conversation, input);
    const existing = this.store.record<Intake>("SELECT value FROM intake WHERE id=?", id);
    if (existing) {
      const { observedAt, attachments, direction, kind } = existing;
      requireThat(input.observedAt === observedAt && normalize(input.attachments) === normalize(attachments) &&
        input.direction === direction && input.kind === kind, "source_conflict");
      // Intake decisions belong to the desk after ingestion.
      return existing;
    }
    const item = { ...input, id };
    this.store.run("INSERT INTO intake VALUES (?, ?)", id, JSON.stringify(item));
    if (item.decision === "pending" || item.decision === "review") {
      this.notify(desk.principal, "intake", id, item.decision === "review" ? "intake_review" : "intake_ready", String(input.revision));
    }
    return item;
  }
  protected intakeFor(binding: Binding, entry: SourceRef): Intake {
    requireThat(binding.conversation, "not_found");
    const item = this.store.record<Intake>("SELECT value FROM intake WHERE id=?", this.sourceId(binding.conversation, entry));
    requireThat(item?.agency === binding.agency && item?.direction === "inbound" &&
      item.decision !== "ignored" && item.decision !== "review", "not_found");
    return item;
  }
  private attach(item: WorkCase, intake: Intake, intent: string) {
    const source = this.intentSource(item.conversation, intake);
    const existing = this.store.one("SELECT case_id FROM intent WHERE source=? AND intent=?", source, intent);
    requireThat(!existing || existing.case_id === item.id, "intent_conflict");
    this.store.run("INSERT OR IGNORE INTO intent VALUES (?, ?, ?)", source, intent, item.id);
    this.store.run("INSERT OR IGNORE INTO case_event VALUES (?, ?, ?)", item.id, intake.id, intent);
    this.store.run("UPDATE intake SET value=? WHERE id=?", JSON.stringify({ ...intake, decision: "linked" }), intake.id);
  }
  openCase(actor: Actor, raw: unknown): WorkCase {
    const input = parse(caseInputs.open_case, raw);
    return this.mutate(actor, ["agency"], "open_case", input, binding => {
      this.intakeFor(binding, input.source);
      if (input.previousCase) this.ownedCase(binding, input.previousCase);
    }, binding => {
      const intake = this.intakeFor(binding, input.source);
      if (input.previousCase) requireThat(this.ownedCase(binding, input.previousCase).state === "closed", "invalid_state");
      const source = this.intentSource(intake.conversation, intake);
      const existing = this.store.one("SELECT case_id FROM intent WHERE source=? AND intent=?", source, input.intent);
      requireThat(!existing, "intent_conflict");
      const { key, previousCase, ...fields } = input;
      const at = this.now();
      const item: WorkCase = {
        ...fields, previousCase, id: this.newId(), owner: binding.principal,
        agency: intake.agency, conversation: intake.conversation, state: "active", waitingParty: "desk",
        effectiveCheckAt: input.checkAt, checkOccurrence: 1, revision: 1, createdAt: at, updatedAt: at,
      };
      this.store.run("INSERT INTO case_record VALUES (?, ?, ?)", item.id, item.owner, JSON.stringify(item));
      this.attach(item, intake, input.intent);
      this.audit(actor.principal, item.id, "open", key, "intake", { newRevision: 1 }, [intake.id]);
      return item;
    });
  }
  linkEvent(actor: Actor, raw: unknown): WorkCase {
    const input = parse(caseInputs.link_event, raw);
    return this.mutate(actor, ["agency"], "link_event", input, binding => {
      this.ownedCase(binding, input.caseId);
      this.intakeFor(binding, input.source);
    }, binding => {
      const item = this.ownedCase(binding, input.caseId);
      this.checkRevision(item, input.expectedRevision);
      requireThat(item.state !== "closed", "invalid_state");
      const intake = this.intakeFor(binding, input.source);
      this.attach(item, intake, input.intent);
      return this.saveCase(item, actor.principal, "link_event", input.key, "additional_source", [intake.id]);
    });
  }
  protected checkRevision(item: { revision: number }, expected: number) {
    requireThat(item.revision === expected, "stale_revision");
  }
  private saveCase(item: WorkCase, actor: string, action: string, key: string, reason: string, refs: string[] = []) {
    const oldRevision = item.revision;
    const next: WorkCase = {
      ...item, revision: oldRevision + 1, updatedAt: this.now(),
      effectiveCheckAt: this.tasks(item.id).filter(task => task.state !== "accepted")
        .reduce((at, task) => task.dueAt < at ? task.dueAt : at, item.checkAt),
    };
    this.store.run("UPDATE case_record SET value=? WHERE id=?", JSON.stringify(next), next.id);
    this.audit(actor, next.id, action, key, reason, { oldRevision, newRevision: next.revision }, refs);
    return next;
  }
  followCase(actor: Actor, raw: unknown): WorkCase {
    const input = parse(caseInputs.follow_case, raw);
    return this.mutate(actor, ["agency"], "follow_case", input,
      binding => { this.ownedCase(binding, input.caseId); }, binding => {
        const item = this.ownedCase(binding, input.caseId);
        this.checkRevision(item, input.expectedRevision);
        const change = input.action;
        requireThat(change === "resume" ? item.state !== "closed" : item.state === "active", "invalid_state");
        requireThat(change !== "wait" || input.waitingParty, "invalid_input");
        requireThat(change !== "verify" || ((item.businessRef || input.businessRef) &&
          input.expectedOutcome && input.verificationMethod), "missing_verification");
        const next: WorkCase = {
          ...item, businessRef: input.businessRef ?? item.businessRef,
          state: change === "resume" ? "active" : change === "wait" ? "waiting" : "verifying",
          waitingParty: change === "wait" ? input.waitingParty! : "desk",
          nextAction: input.nextAction, checkAt: input.checkAt,
          checkOccurrence: item.checkOccurrence + Number(item.checkAt !== input.checkAt),
          expectedOutcome: change === "verify" ? input.expectedOutcome : undefined,
          verificationMethod: change === "verify" ? input.verificationMethod : undefined,
        };
        return this.saveCase(next, actor.principal, change, input.key, input.reason);
      });
  }
  /** Fixture/source bridge. A desk cannot create verification evidence through tools. */
  recordEvidence(raw: unknown): Evidence {
    const input = parse(trustedEvidence, raw);
    return this.store.write(() => {
      const item = this.caseRecord(input.caseId);
      requireThat(item, "not_found");
      requireThat(input.kind !== "outcome" || (input.outcome && item.businessRef), "invalid_input");
      if (input.taskId) {
        const task = this.store.record<Task>("SELECT value FROM task WHERE id=? AND case_id=?", input.taskId, input.caseId);
        requireThat(task?.state === "claimed", "not_found");
      }
      const prior = this.store.record<Evidence>("SELECT value FROM evidence WHERE id=?", input.id);
      const projected: Evidence = { ...input, businessRef: input.kind === "outcome" ? item.businessRef! : undefined };
      if (prior) {
        // Evidence captured by the first schema did not include the business target.
        const expected = prior.businessRef === undefined ? input : projected;
        requireThat(normalize(prior) === normalize(expected), "source_conflict");
        return prior;
      }
      this.store.run("INSERT INTO evidence VALUES (?, ?, ?)", projected.id, projected.caseId, JSON.stringify(projected));
      return projected;
    });
  }
  protected caseEvidence(caseId: string, refs: string[]): Evidence[] {
    return refs.map(id => {
      const item = this.store.record<Evidence>("SELECT value FROM evidence WHERE id=? AND case_id=?", id, caseId);
      requireThat(item, "not_found");
      return item;
    });
  }
  closeCase(actor: Actor, raw: unknown): WorkCase {
    const input = parse(caseInputs.close_case, raw);
    return this.mutate(actor, ["agency"], "close_case", input,
      binding => { this.ownedCase(binding, input.caseId); this.caseEvidence(input.caseId, input.evidenceRefs); }, binding => {
        const item = this.ownedCase(binding, input.caseId);
        this.checkRevision(item, input.expectedRevision);
        requireThat(item.state === "verifying", "invalid_state");
        requireThat(this.tasks(item.id).every(task => !task.required || task.state === "accepted"), "required_task_open");
        const refs = this.caseEvidence(item.id, input.evidenceRefs);
        requireThat(refs.some(entry => entry.kind === "outcome" && entry.outcome === item.expectedOutcome &&
          (entry.businessRef === undefined || entry.businessRef === item.businessRef) && entry.observedAt <= this.now() && entry.observedAt >= item.createdAt), "missing_verification");
        return this.saveCase({ ...item, state: "closed", resolution: input.resolution, evidenceRefs: input.evidenceRefs },
          actor.principal, "close", input.key, input.resolution, input.evidenceRefs);
      });
  }

  protected tasks(caseId: string): Task[] {
    return this.store.records("SELECT value FROM task WHERE case_id=? ORDER BY id", caseId);
  }
  private taskFor(binding: Binding, id: string, access: "assigned" | "owner"): Task {
    const item = this.store.record<Task>("SELECT value FROM task WHERE id=?", id);
    requireThat(item, "not_found");
    if (access === "assigned") requireThat(item.assignee === binding.principal, "not_found");
    else this.ownedCase(binding, item.caseId);
    return item;
  }
  private saveTask(task: Task, actor: string, action: string, key: string, reason: string, refs: string[] = []) {
    const oldRevision = task.revision;
    const next = { ...task, revision: oldRevision + 1 };
    this.store.run("UPDATE task SET value=? WHERE id=?", JSON.stringify(next), next.id);
    this.audit(actor, next.id, action, key, reason, { oldRevision, newRevision: next.revision }, refs);
    return next;
  }
  delegate(actor: Actor, raw: unknown): Task {
    const input = parse(caseInputs.delegate, raw);
    return this.mutate(actor, ["agency"], "delegate", input,
      binding => { this.ownedCase(binding, input.caseId); this.caseEvidence(input.caseId, input.evidenceRefs); }, binding => {
        const item = this.ownedCase(binding, input.caseId);
        this.checkRevision(item, input.expectedRevision);
        const assignee = this.binding(input.assignee);
        requireThat(assignee?.enabled && specialists.includes(assignee.role), "not_found");
        requireThat(item.state !== "closed" && input.dueAt >= this.now(), "invalid_state");
        const { key, expectedRevision, ...fields } = input;
        const task: Task = {
          ...fields, id: this.newId(), requester: actor.principal,
          state: "offered", revision: 1, occurrence: 1, results: [],
        };
        this.store.run("INSERT INTO task VALUES (?, ?, ?, ?)", task.id, task.caseId, task.assignee, JSON.stringify(task));
        this.audit(actor.principal, task.id, "offer", key, "handoff", { newRevision: 1 }, task.evidenceRefs);
        this.saveCase(item, actor.principal, "delegate", key, "task_added", [task.id]);
        this.notify(task.assignee, "task", task.id, "task_offered", this.taskOccurrence(task));
        return task;
      });
  }
  claimTask(actor: Actor, raw: unknown): Task {
    const input = parse(caseInputs.claim_task, raw);
    return this.mutate(actor, specialists, "claim_task", input,
      binding => { this.taskFor(binding, input.taskId, "assigned"); }, binding => {
        const task = this.taskFor(binding, input.taskId, "assigned");
        this.checkRevision(task, input.expectedRevision);
        requireThat(task.state === "offered", "invalid_state");
        return this.saveTask({ ...task, state: "claimed", claimedAt: this.now() }, actor.principal, "claim", input.key, "claim");
      });
  }
  returnTask(actor: Actor, raw: unknown): Task {
    const input = parse(caseInputs.return_task, raw);
    return this.mutate(actor, specialists, "return_task", input, binding => {
      const task = this.taskFor(binding, input.taskId, "assigned");
      const refs = this.caseEvidence(task.caseId, input.evidenceRefs);
      requireThat(refs.every(item => item.taskId === task.id || task.evidenceRefs.includes(item.id)), "not_found");
    }, binding => {
      const task = this.taskFor(binding, input.taskId, "assigned");
      this.checkRevision(task, input.expectedRevision);
      requireThat(task.state === "claimed" && input.reviewAt >= this.now(), "invalid_state");
      requireThat(input.evidenceRefs.length || input.blocker, "missing_evidence");
      const result = {
        result: input.result, evidenceRefs: input.evidenceRefs, unknowns: input.unknowns, blocker: input.blocker, at: this.now(),
      };
      const next = this.saveTask({ ...task, state: "returned", occurrence: task.occurrence + 1,
        dueAt: input.reviewAt, results: [...task.results, result] },
      actor.principal, "return", input.key, "review_requested", result.evidenceRefs);
      this.saveCase(this.caseRecord(task.caseId)!, actor.principal, "task_returned", input.key, "review_requested", [task.id]);
      this.notify(task.requester, "task", task.id, "task_returned", this.taskOccurrence(next));
      return next;
    });
  }
  reviewTask(actor: Actor, raw: unknown): Task {
    const input = parse(caseInputs.review_task, raw);
    return this.mutate(actor, ["agency"], "review_task", input,
      binding => { this.taskFor(binding, input.taskId, "owner"); }, binding => {
        const task = this.taskFor(binding, input.taskId, "owner");
        this.checkRevision(task, input.expectedRevision);
        requireThat(task.state === "returned", "invalid_state");
        const latest = task.results.at(-1)!;
        const accept = input.decision === "accept";
        requireThat(accept ? latest.evidenceRefs.length && !latest.blocker && !latest.unknowns.length
          : input.dueAt && input.dueAt >= this.now(), "incomplete_review");
        const result = { ...latest, review: { decision: input.decision, reason: input.reason, at: this.now() } };
        const next = this.saveTask({
          ...task, state: accept ? "accepted" : "offered", occurrence: task.occurrence + 1,
          dueAt: accept ? task.dueAt : input.dueAt!, claimedAt: accept ? task.claimedAt : undefined,
          results: [...task.results.slice(0, -1), result],
        }, actor.principal, input.decision, input.key, input.reason);
        this.saveCase(this.caseRecord(task.caseId)!, actor.principal, "task_reviewed", input.key, input.reason, [task.id]);
        if (!accept) this.notify(task.assignee, "task", task.id, "task_offered", this.taskOccurrence(next));
        return next;
      });
  }

  protected page<T>(binding: Binding, label: string, input: { cursor?: string; limit: number },
    get: (after: string, limit: number) => T[], key: (item: T) => string): RecordPage<T> {
    const signature = (value: string) => createHmac("sha256", this.cursorSecret)
      .update(normalize([binding.principal, binding.generation, label, value])).digest("base64url");
    let after = "";
    if (input.cursor) {
      const [position, proof, ...extra] = input.cursor.split(".");
      requireThat(!extra.length && proof === signature(position), "invalid_cursor");
      after = Buffer.from(position, "base64url").toString("utf8");
    }
    const items = get(after, input.limit + 1);
    const more = items.length > input.limit;
    if (more) items.pop();
    if (!more) return { items };
    const value = Buffer.from(key(items.at(-1)!)).toString("base64url");
    return { items, nextCursor: `${value}.${signature(value)}` };
  }
  private queryCases(binding: Binding, filter: CaseFilter) {
    const conditions: string[] = [];
    const args: string[] = [];
    if (binding.role === "agency") {
      conditions.push("owner=?", "json_extract(value, '$.agency')=?", "json_extract(value, '$.conversation')=?");
      args.push(binding.principal, binding.agency!, binding.conversation!);
    }
    if (filter.agency) { conditions.push("json_extract(value, '$.agency')=?"); args.push(filter.agency); }
    if (filter.owner) { conditions.push("owner=?"); args.push(filter.owner); }
    if (filter.state === "overdue") {
      conditions.push("json_extract(value, '$.state') <> 'closed'", "json_extract(value, '$.effectiveCheckAt') <= ?");
      args.push(this.now());
    } else if (filter.state) {
      conditions.push("json_extract(value, '$.state')=?"); args.push(filter.state);
    }
    if (filter.search) {
      conditions.push("instr(lower(json_extract(value, '$.goal')), lower(?)) > 0");
      args.push(filter.search);
    }
    return { where: conditions.length ? `${conditions.join(" AND ")} AND ` : "", args };
  }
  listCases(actor: Actor, raw: unknown = {}) {
    const filter = parse(caseFilter, raw);
    return this.store.read(() => {
      const binding = this.authorized(actor, ["agency", "operations"]);
      const { where, args } = this.queryCases(binding, filter);
      const { cursor, limit, ...scope } = filter;
      return this.page(binding, normalize(["cases", scope]), filter, (after, size) =>
        this.store.records<WorkCase>(`SELECT value FROM case_record WHERE ${where}id>? ORDER BY id LIMIT ?`,
          ...args, after, size), item => item.id);
    });
  }
  countCases(actor: Actor, raw: unknown = {}): number {
    const filter = parse(caseFilter.omit({ cursor: true, limit: true }), raw);
    return this.store.read(() => {
      const { where, args } = this.queryCases(this.authorized(actor, ["agency", "operations"]), { ...filter, limit: 30 });
      return Number(this.store.one(`SELECT count(*) AS total FROM case_record WHERE ${where}1=1`, ...args)?.total);
    });
  }
  caseDetails(actor: Actor, id: string, raw: unknown = {}) {
    const input = parse(pageInput, raw);
    return this.store.read(() => {
      const binding = this.authorized(actor, ["agency", "operations"]);
      const item = this.visibleCase(binding, id);
      const tasks = this.tasks(id).slice(0, 100);
      const timeline = this.page(binding, `audit:${id}`, input, (after, limit) =>
        this.store.records<Audit>(`SELECT audit.value FROM audit WHERE (subject=? OR subject IN
          (SELECT id FROM task WHERE case_id=?)) AND CAST(rowid AS INTEGER)>? ORDER BY rowid LIMIT ?`,
        id, id, Number(after), limit), entry => String(this.store.one("SELECT rowid FROM audit WHERE id=?", entry.id)?.rowid));
      return { item, tasks, timeline };
    });
  }
  listAssignedTasks(actor: Actor, raw: unknown = {}) {
    const input = parse(pageInput, raw);
    return this.store.read(() => {
      const binding = this.authorized(actor, specialists);
      return this.page(binding, "assigned_tasks", input, (after, size) =>
        this.store.records<Task>("SELECT value FROM task WHERE assignee=? AND id>? ORDER BY id LIMIT ?",
          binding.principal, after, size), item => item.id);
    });
  }

  protected notify(recipient: string, kind: Notice["kind"], subject: string, reason: string, occurrence: string) {
    const id = stableId("notice", recipient, kind, subject, reason, occurrence);
    const notice: Notice = { id, recipient, kind, subject, reason, occurrence, availableAt: this.now(), state: "pending" };
    this.store.run("INSERT OR IGNORE INTO notice VALUES (?, ?, ?, ?)", id, recipient, notice.availableAt, JSON.stringify(notice));
  }
  private taskOccurrence(task: Task) { return `${task.occurrence}/${task.dueAt}`; }
  private noticeRecord(id: string) {
    return this.store.record<Notice>("SELECT value FROM notice WHERE id=?", id);
  }
  private storeNotice(notice: Notice) {
    this.store.run("UPDATE notice SET value=? WHERE id=?", JSON.stringify(notice), notice.id);
  }
  protected noticeIsCurrent(notice: Notice): boolean {
    if (notice.kind === "case") {
      const item = this.caseRecord(notice.subject);
      if (notice.reason !== "case_due") return Boolean(item && item.state !== "closed");
      return Boolean(item && item.state !== "closed" &&
        notice.occurrence === `${item.checkOccurrence}/${item.checkAt}`);
    }
    if (notice.kind === "task") {
      const task = this.store.record<Task>("SELECT value FROM task WHERE id=?", notice.subject);
      if (!task || notice.occurrence !== this.taskOccurrence(task)) return false;
      if (["task_returned", "review_overdue"].includes(notice.reason)) return task.state === "returned";
      if (["task_offered", "offer_overdue"].includes(notice.reason)) return task.state === "offered";
      return task.state === "offered" || task.state === "claimed";
    }
    if (notice.kind === "intake") {
      const intake = this.store.record<Intake>("SELECT value FROM intake WHERE id=?", notice.subject);
      return intake?.decision === "pending" || intake?.decision === "review";
    }
    return true;
  }
  private refreshNotice(notice: Notice, now: string): Notice {
    if (notice.state === "pending" || notice.state === "leased") {
      if (!this.noticeIsCurrent(notice) && !notice.commandKey) return { ...notice, state: "superseded" };
      if (notice.state === "leased" && notice.leaseUntil! <= now) {
        return notice.commandKey ? { ...notice, state: "reconcile" }
          : { ...notice, state: "pending", leaseUntil: undefined, deliveryKey: undefined };
      }
    }
    return notice;
  }
  readInbox(actor: Actor, raw: unknown = {}) {
    const input = parse(pageInput, raw);
    return this.store.read(() => {
      const binding = this.authorized(actor);
      const now = this.now();
      return this.page(binding, "inbox", input, (after, limit) => {
        const rows = this.store.records<Notice>(`SELECT value FROM notice
          WHERE recipient=? AND available_at<=? AND (available_at || '/' || id)>?
          AND json_extract(value, '$.state') IN ('pending','leased','reconcile') ORDER BY available_at,id`,
        actor.principal, now, after);
        return rows.map(row => this.refreshNotice(row, now))
          .filter(row => row.state !== "superseded").slice(0, limit);
      }, item => `${item.availableAt}/${item.id}`);
    });
  }
  leaseNext(actor: Actor, ttlMs = 30_000): Notice | undefined {
    requireThat(Number.isSafeInteger(ttlMs) && ttlMs > 0 && ttlMs <= 600_000, "invalid_input");
    return this.store.write(() => {
      this.authorized(actor);
      const now = this.now();
      const rows = this.store.records<Notice>(`SELECT value FROM notice
        WHERE recipient=? AND available_at<=? AND json_extract(value, '$.state') IN ('pending','leased','reconcile')
        ORDER BY available_at,id`, actor.principal, now);
      const live = rows.map(row => {
        const current = this.refreshNotice(row, now);
        if (current !== row) this.storeNotice(current);
        return current;
      });
      if (live.some(row => row.state === "leased" || row.state === "reconcile")) return;
      const next = live.find(row => row.state === "pending");
      if (!next) return;
      const leased: Notice = { ...next, state: "leased", leaseUntil: addMs(now, ttlMs), deliveryKey: this.newId() };
      this.storeNotice(leased);
      return leased;
    });
  }
  startDelivery(actor: Actor, id: string, key: string, originalCommandKey: string) {
    this.store.write(() => {
      this.authorized(actor);
      const row = this.noticeRecord(id);
      requireThat(row?.recipient === actor.principal, "not_found");
      requireThat(row.state === "leased" && row.deliveryKey === key && row.leaseUntil! > this.now() &&
        this.noticeIsCurrent(row) && !row.commandKey, "delivery_unavailable");
      const commandKey = parse(ref, originalCommandKey);
      requireThat(!this.store.one("SELECT 1 FROM receipt WHERE principal=? AND generation=? AND key=?",
        actor.principal, actor.generation, commandKey), "key_conflict");
      this.storeNotice({ ...row, commandKey, deliveryGeneration: actor.generation });
    });
  }
  ackNotice(actor: Actor, raw: unknown): Notice {
    const input = parse(caseInputs.ack_notice, raw);
    return this.mutate(actor, undefined, "ack_notice", input, binding => {
      requireThat(this.noticeRecord(input.noticeId)?.recipient === binding.principal, "not_found");
    }, () => {
      const row = this.refreshNotice(this.noticeRecord(input.noticeId)!, this.now());
      requireThat(row.state === "pending" || row.state === "leased", "delivery_unavailable");
      requireThat(row.state === "pending" ? !input.deliveryKey : row.deliveryKey === input.deliveryKey,
        "delivery_unavailable");
      requireThat(this.noticeIsCurrent(row), "delivery_unavailable");
      const next: Notice = { ...row, state: "acknowledged", leaseUntil: undefined };
      this.storeNotice(next);
      this.audit(actor.principal, row.id, "ack", input.key, "processed");
      return next;
    });
  }
  reconcileNotice(actor: Actor, id: string, originalKey: string, originalCommandKey: string) {
    this.store.write(() => {
      this.authorized(actor, ["operations"]);
      const item = this.noticeRecord(id);
      requireThat(item, "not_found");
      const row = this.refreshNotice(item, this.now());
      requireThat(row.state === "reconcile" && row.deliveryKey === originalKey && row.commandKey === originalCommandKey, "delivery_unavailable");
      const prior = this.store.one(
        "SELECT 1 FROM receipt WHERE principal=? AND generation=? AND key=?",
        row.recipient, row.deliveryGeneration!, originalCommandKey,
      );
      requireThat(prior, "ambiguous_delivery");
      this.storeNotice({ ...row, state: "acknowledged", leaseUntil: undefined });
      this.audit(actor.principal, id, "reconcile", originalKey, "original_receipt", undefined, [originalCommandKey]);
    });
  }
  protected scanAdditional(_at: string) {}
  scan() {
    return this.store.write(() => {
      const at = this.now();
      const due = this.store.records<WorkCase>(`SELECT value FROM case_record
        WHERE json_extract(value, '$.state') <> 'closed' AND json_extract(value, '$.checkAt')<=?`, at);
      for (const item of due) {
        this.notify(item.owner, "case", item.id, "case_due", `${item.checkOccurrence}/${item.checkAt}`);
      }
      const tasks = this.store.records<Task>(`SELECT value FROM task
        WHERE json_extract(value, '$.state') <> 'accepted' AND json_extract(value, '$.dueAt')<=?`, at);
      const operations = this.enabledRole("operations");
      for (const task of tasks) {
        const review = task.state === "returned";
        this.notify(review ? task.requester : task.assignee, "task", task.id,
          review ? "review_overdue" : "task_due", this.taskOccurrence(task));
        if (task.state !== "claimed" && addMs(task.dueAt, this.graceMs) <= at) {
          for (const operator of operations) {
            this.notify(operator.principal, "task", task.id, review ? "review_overdue" : "offer_overdue", this.taskOccurrence(task));
          }
        }
      }
      this.scanAdditional(at);
      const notices = this.store.records<Notice>(`SELECT value FROM notice
        WHERE json_extract(value, '$.state') IN ('pending','leased')`);
      for (const notice of notices) {
        const updated = this.refreshNotice(notice, at);
        if (updated !== notice) this.storeNotice(updated);
      }
      this.store.run("INSERT INTO health VALUES ('scheduler', ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value",
        JSON.stringify({ at, dueCases: due.length, dueTasks: tasks.length }));
      return { at, dueCases: due.length, dueTasks: tasks.length, modelCalls: 0 };
    });
  }
}
