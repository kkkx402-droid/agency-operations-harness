import { z } from "zod";

export const roles = ["agency", "operations", "reconciliation", "experience", "curator", "engineering"] as const;
export type Role = (typeof roles)[number];
export const ref = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/);
export const note = z.string().trim().min(1).max(2000);
export const instant = z.iso.datetime().transform(value => new Date(value).toISOString());
export const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const evidence = z.array(ref).min(1).max(20);
export const receipt = { key: ref };
export const update = { ...receipt, expectedRevision: version };
export const bindingSchema = z.strictObject({
  principal: ref, role: z.enum(roles), agency: ref.optional(), conversation: ref.optional(),
  generation: version, enabled: z.boolean(), thread: ref.optional(), modelProfile: note,
  skills: z.array(ref).max(20),
});
export type Binding = z.infer<typeof bindingSchema>;
export interface Actor {
  readonly principal: string;
  readonly generation: number;
}
export interface Clock { now(): string }
export const systemClock: Clock = { now: () => new Date().toISOString() };
export class FakeClock implements Clock {
  private value: string;
  constructor(initial: string) { this.value = instant.parse(initial); }
  now(): string { return this.value; }
  set(value: string) { this.value = instant.parse(value); }
}

export type Scope = { agency: string; conversation: string };
export interface SourceRef { provider: string; event: string; revision: number }
export interface Intake extends Scope, SourceRef {
  id: string; observedAt: string; direction: "inbound" | "outbound" | "system";
  kind: string; attachments: string[]; decision: "pending" | "review" | "ignored" | "linked" | "deferred" | "skipped";
}
export interface WorkCase extends Scope {
  id: string; owner: string; goal: string; source: SourceRef; intent: string;
  businessRef: string | null; previousCase?: string; priority: "normal" | "urgent";
  state: "active" | "waiting" | "verifying" | "closed";
  nextAction: string; waitingParty: "desk" | "agency" | "operator" | "platform" | "internal";
  checkAt: string; effectiveCheckAt: string; checkOccurrence: number;
  expectedOutcome?: string; verificationMethod?: string; resolution?: string; evidenceRefs?: string[];
  revision: number; createdAt: string; updatedAt: string;
}
export interface TaskResult {
  result: string; evidenceRefs: string[]; unknowns: string[]; blocker?: string; at: string;
  review?: { decision: "accept" | "reject"; reason: string; at: string };
}
export interface Task {
  id: string; caseId: string; requester: string; assignee: string; objective: string;
  evidenceRefs: string[]; acceptance: string; dueAt: string; required: boolean;
  state: "offered" | "claimed" | "returned" | "accepted"; revision: number;
  occurrence: number; claimedAt?: string; results: TaskResult[];
}
export interface Evidence {
  id: string; caseId: string; taskId?: string; kind: "source" | "reply" | "outcome";
  outcome?: string; businessRef?: string; observedAt: string;
}
export interface Notice {
  id: string; recipient: string; kind: "case" | "task" | "intake" | "issue" | "source_review";
  subject: string; reason: string; occurrence: string; availableAt: string;
  state: "pending" | "leased" | "acknowledged" | "superseded" | "reconcile";
  leaseUntil?: string; deliveryKey?: string; commandKey?: string; deliveryGeneration?: number;
}
export interface Audit {
  id: string; at: string; actor: string; subject: string; action: string;
  key: string; reason: string; oldRevision?: number; newRevision?: number; evidenceRefs: string[];
  context?: { skills: string[]; rules: string[] };
}
export class DomainError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
export function requireThat(value: unknown, code: string): asserts value {
  if (!value) throw new DomainError(code);
}
export function addMs(at: string, ms: number): string {
  return new Date(Date.parse(at) + ms).toISOString();
}
