import { FakeClock } from "./model.ts";
import type { Binding } from "./model.ts";
import type { CaseService } from "./service.ts";

export const time = (hhmm: string) => `2030-02-04T${hhmm}:00.000Z`;
export const fixtureClock = () => new FakeClock(time("09:00"));
export const bindings: Binding[] = [
  { principal: "desk-north", role: "agency", agency: "fictional-north", conversation: "group-104",
    generation: 1, enabled: true, modelProfile: "general-medium", skills: ["intake-v1", "evidence-v1"] },
  { principal: "desk-west", role: "agency", agency: "fictional-west", conversation: "group-204",
    generation: 1, enabled: true, modelProfile: "general-medium", skills: ["intake-v1", "evidence-v1"] },
  { principal: "qa", role: "experience", generation: 1, enabled: true, modelProfile: "visual-medium", skills: ["retest-v1"] },
  { principal: "qa-other", role: "experience", generation: 1, enabled: true, modelProfile: "visual-medium", skills: ["retest-v1"] },
  { principal: "operator", role: "operations", generation: 1, enabled: true, modelProfile: "reasoning-high", skills: ["triage-v1"] },
  { principal: "curator", role: "curator", generation: 1, enabled: true, modelProfile: "reasoning-high", skills: ["rules-v1"] },
  { principal: "engineering", role: "engineering", generation: 1, enabled: true, modelProfile: "coding-high", skills: ["build-v1"] },
  { principal: "reconciliation", role: "reconciliation", generation: 1, enabled: true, modelProfile: "reasoning-high", skills: ["evidence-v1"] },
];
export const source17 = { provider: "fictional-channel", event: "17", revision: 1 };
export function projection(side: "north" | "west", overrides = {}) {
  return {
    ...source17, agency: `fictional-${side}`, conversation: side === "north" ? "group-104" : "group-204",
    observedAt: time("09:00"), direction: "inbound", kind: "question", attachments: [],
    decision: "pending", ...overrides,
  };
}
export function openInput(side: "north" | "west", overrides = {}) {
  return {
    source: source17, intent: "application-next-step", key: `intake-${side}`, goal: "Continue the fictional application",
    priority: "normal", businessRef: `application-${side}`, nextAction: "Check the next application step",
    checkAt: time("09:30"), ...overrides,
  };
}
export function seedCase(service: CaseService, side: "north" | "west" = "north", overrides = {}) {
  service.recordIntake(projection(side));
  const actor = service.launch(`desk-${side}`);
  return { actor, item: service.openCase(actor, openInput(side, overrides)) };
}
export function verifyInput(caseId: string, revision: number) {
  return {
    caseId, expectedRevision: revision, action: "verify", expectedOutcome: "Partner can continue",
    verificationMethod: "Read the synthetic partner projection", reason: "Next step available",
    nextAction: "Verify partner can continue", checkAt: time("10:30"), key: "verify",
  };
}
export function offerInput(caseId: string, revision: number, overrides = {}) {
  return {
    caseId, expectedRevision: revision, assignee: "qa", dueAt: time("09:30"), key: "offer",
    objective: "Reproduce the application step", acceptance: "Compare both test identities",
    evidenceRefs: [], required: true, ...overrides,
  };
}
