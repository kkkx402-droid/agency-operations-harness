# Implementation contracts

The CLI, Model Context Protocol (MCP) and local operator interface share a validated domain service. See the [local runbook](runbook.md) for the implemented snapshot shapes and launch steps.

## Bound sessions

The trusted launcher selects a principal from a private registry. A model may not pass a session ID to impersonate another role. Validate binding generation on every operation, including a resumed connection. Reject unknown, disabled, duplicate or changed bindings until explicitly reconciled.

Example of a fictional desk entry, with no real host or credential attached:

```json
{
  "principal": "desk-north",
  "role": "agency",
  "agency": "agency-north",
  "conversation": "group-104",
  "generation": 1,
  "enabled": true,
  "modelProfile": "general-medium"
}
```

Every mutation carries a stable request key. Updates also carry the expected revision. The service derives the principal, time and applicable permissions. Validate authorization before returning a cached response. Identical retries return the original receipt. Conflicting reuse fails. Concurrent updates must yield one commit and one stale-revision response.

## Minimum tool surface

| Tools | Caller | Required behavior |
| --- | --- | --- |
| `work_context`, `read_inbox`, `ack_notice` | Bound role | Scoped work, applicable rules and ordered notices. Acknowledge a processed notice without closing the case. |
| `lookup_fact`, `prepare_draft` | Desk | Resolve a permitted business reference. Return known fields with provenance, missing inputs and any conflict. No submission. |
| `open_case`, `link_event`, `follow_case`, `close_case` | Owning desk | Enforce source binding, permitted transitions and review evidence. |
| `delegate`, `review_task` | Owning desk | Create a bounded request or accept / reject a returned task. |
| `claim_task`, `return_task` | Assigned specialist | Atomic claim. Return evidence or a specifically identified blocker, without changing case ownership. |
| `flag_issue` | Desk | Submit an observation linked to an owned case. Do not reveal whether another agency reported it. |
| `triage_issue`, `route_issue`, `daily_report` | Operations | Group, classify, prioritize and approve a redacted brief. No external delivery. |
| `deliver_fix` | Engineering | Report a version and test reference for a routed issue. |
| `verify_fix` | Independent QA | Test the specified build and affected role. Return failures to engineering. |
| `propose_rule`, `review_rule` | Curator, then operations | Require evidence, exceptions and a different reviewer. Publish a scoped version. |

Tool names are a convenience. Enforce the same checks inside the service even if a caller skips tool discovery. Read operations never mark work complete. Use bounded pages and opaque cursors scoped to the current principal.

## Example handoff

A desk has already checked the application. It needs QA to establish whether the partner can see the next action.

```json
{
  "key": "followup-17-review-1",
  "caseId": "case-17",
  "expectedRevision": 3,
  "toRole": "experience",
  "objective": "Reproduce the missing next action with a partner test identity",
  "acceptance": "Compare both roles on the same fixture and identify the first blocked step",
  "evidenceRefs": ["fixture-application-17"],
  "dueAt": "2030-02-04T10:30:00Z"
}
```

Return a stable task ID, revision and receipt. A returned task includes result, evidence references and outstanding unknowns. The owner must explicitly accept or request rework.

## Read-only adapters

| Source | Accepted projection | Required protections |
| --- | --- | --- |
| Conversation | Authorized conversation ID, source event ID, revision, direction, event kind, observed time and attachment references. | Ignore outbound and system noise. Unknown sender or scope goes to review. Treat text as untrusted. Do not persist message bodies, submit a reply or acknowledge upstream. |
| Business platform | Scoped business ID, authorized agency, approved status, source version, observed time, allowed display fields and their provenance. | Match agency before exposing anything. Reject conflicting assignments, stale updates and ambiguous references. Exclude credentials, unrestricted mail and billing content. |
| Schedule | UTC instant, configured grace period and reporting time zone. | Scan on startup and at bounded intervals. Dedupe by subject, due occurrence, reason and recipient. |

Begin with offline snapshots and a fake clock. For an optional network reader, use a trusted operator-configured HTTPS endpoint and read-only identity. Restrict method and destination, disable redirects, set time and response-size limits, redact failures and validate the entire projection before committing. The model cannot select a URL, file or credential. An empty, partial or failed page cannot prove deletion or completion.

## Daily review

Use a local-day window and a stable report date. Include new signals, unresolved carry-over, urgent items, overdue commitments, items awaiting a build or retest, verified fixes and recurrence counts. Sort urgent impact first, then affected agencies, recurrence and age. Show counts of distinct agencies and cases separately. An internal report may link to scoped evidence. Engineering receives only explicitly reviewed, redacted briefs. Generating a report never sends it.

## Failure behavior

| Condition | Stable behavior |
| --- | --- |
| Unknown ID or forbidden scope | Same non-disclosing response. No counts or existence clues. |
| Stale revision or binding | Refuse the mutation. Refresh the authorized view before retrying. |
| Duplicate key, different payload | Return a conflict. Never overwrite a prior receipt. |
| Missing or contradictory facts | Preserve the unknown, request review and keep a check time. |
| Timeout or ambiguous delivery | Reconcile the original request. Keep work visible and avoid automatic resubmission. |
| Adapter failure or stale snapshot | Show last successful observation and degraded status. Preserve open cases. |
