# Runtime agents and handoffs

This document specifies runtime responsibilities. See [AGENTS.md](../AGENTS.md) for coding instructions.

## One desk per conversation

A desk is the accountable support role for one bound conversation. It can own many concurrent cases. Replacing a model or restoring a thread preserves the desk identity. Each additional group receives its own binding, even when the same agency operates both groups.

With three groups, the reference layout has three desks and four shared roles. Engineering joins on demand. The scheduler runs in ordinary code. It does not need a model to detect due work.

| Role | Trigger and responsibility | Result and limits | Initial model profile |
| --- | --- | --- | --- |
| Agency desk × N | New request, due case, changed platform fact or returned task. Locate the right record, prepare what is known and ask only for missing facts. | Owns the case until verification. May draft a response for its own group. No outbound capability in phase one. | General tool use, medium |
| Operations / product | Urgent signal, unclaimed work, missed deadline or daily review. Group cases by user goal and failure step. | Assign a bounded investigation, review public-safe briefs and approve rules. No routine group replies. | Complex reasoning, high |
| Reconciliation | A discrepancy in attribution, amount, currency or supporting documents. | Return a finding, evidence reference and remaining uncertainty. No payment or refund authority. | Complex reasoning, high |
| Experience / QA | A user could not find, understand or complete a step. A candidate fix is ready. | Reproduce and retest using separate test identities. May reject a fix. Cannot certify its own implementation. | Visual interaction, medium |
| Rule curator | A correction, repeated exception or verified new procedure. | Propose a scoped rule with evidence, exceptions and expiry. Operations approves. | Complex reasoning, high |
| Engineering | An approved, redacted issue with acceptance criteria. | Return a build reference, test evidence and limitations. Cannot close its own issue. | Coding, high or higher |

Model selection is a deployment setting. A reference deployment could use GPT-6.2 Sol for desks, GPT-6.3 Astra for operations, reconciliation and rules, GPT-6.1 Terra for visual review and a coding model for engineering. These are starting points for evaluation. No paid provider is required to test the contracts.

## Routing decisions

| Situation | First action | Escalate when |
| --- | --- | --- |
| Existing information is available | Desk retrieves the minimum scoped facts and prepares the next step. | The evidence conflicts or the needed field is unavailable. |
| A fact is known only to the requester | Ask for that one fact in a draft and schedule a recheck. | A missed commitment materially blocks progress. |
| A privileged decision is needed | Prepare the target, evidence and precise choice for the authorized human. | No decision arrives by the agreed check time. |
| A person repeatedly explains the same status | Log a product signal and keep serving the case. | Operations requests QA reproduction or identifies a rule gap. |
| A discrepancy involves money | Preserve read-only handling and route to reconciliation. | Missing authority, conflicting ownership or possible loss requires a human. |
| Several people are blocked or data is at risk | Alert operations immediately using an internal notice. | Operations coordinates the incident without waiting for the daily digest. |
| Evidence is insufficient | Say which fact is unknown and where it can be checked. | Never turn an inference into an approval or a verified fix. |

## Handoff contract

The desk sends the case reference, one objective, minimum relevant evidence, acceptance criteria, due time and return destination. The recipient claims the task, records the result and returns it. The owner accepts it or describes the gap and requests rework. A handoff never transfers the desk's channel permissions.

Share only approved, redacted text across roles. Finance receives the discrepancy and supporting references. QA receives a reproducible scenario. Engineering receives a reviewed issue without agency identifiers. A cross-group report gives counts rather than private examples.

## Guidance loaded at runtime

Combine the role brief, current permissions, applicable approved rules, current work and fresh source facts. Keep source content clearly marked as untrusted. Use skills for reusable procedures such as evidence review. Store individual deadlines, permissions and business state outside prompts. On every resume, reload effective rules and current records before acting.

## Minimum role procedure package

| Procedure | Required steps | Stop or escalation condition |
| --- | --- | --- |
| Common intake | Check binding, provenance, freshness and open work. Link the source once. | Unknown identity or ambiguous reference goes to operator review. |
| Partner assistance | Look up the original record, prepare supported fields, identify the smallest missing input and set a check time. | A missing authorization stays with the responsible human. |
| Evidence review | Compare source, target, timing and conflicting facts. Preserve uncertainty. | Never infer payment or completion from a screenshot alone. |
| Experience review | Try the affected role first, compare the other role, identify the first divergence and save a redacted reproduction. | Stop if reproducing it would change a live record or expose restricted information. |
| Daily triage | Identify missed commitments, deduplicate signals, prioritize and review the minimum shareable brief. | Urgent impact creates an immediate internal notice. Drafts are not sent. |
| Rule maintenance | Record scope, exceptions, evidence, proposed version and reviewer. | A local preference remains local unless a reviewer approves wider applicability. |

A skill package can implement these procedures as versioned instructions. The service enforces all permissions and state transitions even when a procedure is missing or a model ignores it. Keep the loaded procedure and rule versions in the work audit so a decision can be reproduced.
