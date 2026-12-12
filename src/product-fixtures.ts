import { time } from "./synthetic.ts";

export const brief = {
  scenario: "A synthetic partner opens an application with a supported next step.",
  reproduction: ["Open the practice application as a partner", "Compare the next step with the operator view"],
  expected: "Both test views show the permitted instruction.",
  workaround: "Use the supported help entry to continue.",
  acceptance: ["The partner can see the instruction", "The operator view remains readable"],
};
export function signalInput(caseId: string, evidenceRef: string, overrides = {}) {
  return {
    key: "signal", caseId, evidenceRef, journey: "application-progress", step: "find-next-step",
    goal: "Continue an application", actual: "The next step is not shown", expected: "Show the permitted next action",
    affectedRole: "partner", impact: "normal", ...overrides,
  };
}
export const issueTriage = {
  key: "triage", classification: "workflow", cause: "instruction-omitted", nextCheck: time("10:30"),
  reason: "Confirmed the same failing step and cause with the synthetic projections",
};
export function testViews(build: string, expectedRevision: number, issueId: string) {
  if (!["fixture-build-1", "fixture-build-2"].includes(build)) throw new Error("unknown_synthetic_build");
  const environment = "synthetic-isolated-environment";
  const testIdentities = [
    { identity: "partner", fixtureIdentity: "fixture-partner-identity" },
    { identity: "operator", fixtureIdentity: "fixture-operator-identity" },
  ];
  const fixture = {
    operator: { nextStep: "Continue to the practice form" },
    partner: build === "fixture-build-1" ? {} : { nextStep: "Continue to the practice form" },
  };
  const probes = testIdentities.map((user, index) => {
    const screen = fixture[user.identity as keyof typeof fixture];
    const pass = "nextStep" in screen;
    return { ...user, pass, observed: pass ? "Permitted instruction displayed" : "Instruction absent",
      evidenceRef: `fixture-proof-${build}-${index}` };
  });
  return {
    key: `qa-${build}`, issueId, expectedRevision, build, environment, probes,
    failedStep: probes.every(probe => probe.pass) ? undefined : "find-next-step",
    nextCheck: time("10:45"),
  };
}
export const candidate = {
  key: "candidate", topic: "application-instructions", scope: { kind: "agency", agency: "fictional-north" },
  rationale: "The synthetic portal exposes the instruction after intake.",
  preconditions: ["The read-only projection is current"], procedure: ["Check the underlying application observation"],
  exceptions: ["Escalate if the instruction requires operator authorization"],
  evidenceRefs: ["rule-source"], effectiveAt: time("09:00"),
};
