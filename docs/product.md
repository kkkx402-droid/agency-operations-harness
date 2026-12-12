# Product brief

**Status** · Proposed first release. [Implementation plan](implementation-plan.md) · [Acceptance matrix](acceptance.md)

## Problem

A shared assistant can read several groups correctly yet lose an obligation when replies, approvals, investigations and follow-ups compete for attention. A summary of the last conversation rarely answers “Who promised what, what is still missing, and when will we look again?”

The project has two outcomes. Help the partner finish the present task with less human intervention. Then use that interaction to remove obstacles from the product.

## Requirements

| ID | Outcome | Acceptance |
| --- | --- | --- |
| R1 | One long-lived desk per group. A renamed group or restarted model cannot silently change its identity. | A01–A03 |
| R2 | Every open case shows its original owner, the next useful action, the waiting party and the next check. | A04–A06 |
| R3 | A specialist receives the minimum facts to perform a step. The original desk reviews the return. | A07–A09 |
| R4 | A clock or changed source fact creates durable work without someone posting another message. | A10–A13 |
| R5 | Product friction is aggregated separately from service resolution and tested by the affected role. | A14–A17 |
| R6 | Approved procedures are versioned and distinguish a general rule from a local preference. | A18–A19 |
| R7 | A clean checkout demonstrates these behaviors with no external credentials, production traffic or model call. | A20–A24 |

## What proactive help means

When new information arrives, identify the correct case, check the authoritative facts and prepare the work that can be completed safely. A draft should contain the already known fields, their provenance and any genuinely missing inputs. Record the specific blocker and the next check. If another role is needed, specify the smallest useful task. Recheck the original outcome before closing.

A specialist's answer, a sent reply, a portal submission, a merged change and a tested release are different facts. The interface must show which fact is supported.

## Product feedback

Capture a signal when the partner cannot find an entry point, has to retype known data, receives an ambiguous status, needs manual help to recover or repeatedly waits without an explanation. Keep incomplete hypotheses as signals. A single question does not establish a defect.

QA checks the intended permissions, reproduces the step under the affected role, then compares the operator view. Classify the cause as navigation, missing or stale information, authorization, integration, workflow, policy, incident or unresolved. Some differences are intentional. Never propose exposing restricted data simply to make the screens match.

## Measures

| Measure | Definition |
| --- | --- |
| Time to useful action | First evidence-backed lookup, prepared action or targeted request minus initial inbound time. Exclude acknowledgements. |
| Preventable human intervention | Cases where a person had to chase or perform an already permitted step divided by eligible cases. Count mandatory approvals separately. |
| Follow-up reliability | Due checks completed on time divided by checks due in the reporting window. Keep missed checks visible after restart. |
| Independent verification | Delivered fixes passing a role-matched test divided by fixes submitted for retest. Report pending counts. |
| Repeat friction | Cases matching a prior issue per 100 attempts at the same step, before and after a known release. If attempt volume is missing, report counts only. |

Use synthetic replay to test calculation and behavior. Real improvements require a separately approved observation period.

## Phase-one limits

One trusted host, multiple scoped sessions, local persistence and read-only integrations. Produce drafts and an internal daily report. No automatic customer contact, live data writes, purchases, refunds, production deployment, unattended model launches or migration of existing channel ownership. The first release does not need a hosted control plane, distributed queues or vendor-specific accounts.
