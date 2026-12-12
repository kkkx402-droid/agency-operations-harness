# Domain model and lifecycle

## Records

Names below describe the public contracts. The implementation may normalize internal tables differently while preserving constraints.

| Record | Required information and invariants |
| --- | --- |
| Binding | Stable principal, role, allowed agency and conversation, generation, enabled state, optional provider thread reference, model profile and skill set. One active desk per conversation. |
| Intake | Provider, stable conversation ID, event reference and revision, observed time, projected direction, decision and linked case references. Unique at source revision. |
| Case | ID, agency, conversation, immutable owner desk, goal, source reference, business reference or explicit unresolved marker, priority, state, next action, waiting party, next check, revision and timestamps. |
| Task | ID, parent case, requester, assignee, objective, allowed evidence references, acceptance criteria, due time, claim, result, evidence, review and revision. |
| Signal | Source case, user goal, failed step, actual and expected behavior, affected role, impact, optional workaround and source evidence reference. |
| Issue | ID, reviewed grouping key, linked signals, severity, product owner, classification, next check, redacted brief, acceptance criteria, build reference, test identity class and retest evidence. |
| Rule | Topic, version, scope, rationale, preconditions, procedure, exceptions, source evidence, author, independent reviewer, effective time and optional expiry. |
| Action draft | Parent case, business target, proposed fields and evidence per field, missing inputs, status and source revision. A stale source invalidates the draft. No executor in phase one. |
| Audit event | Append-only ID, UTC time, actor, subject, action, old and new revision, correlation key, decision reason and evidence references. Exclude secret values and raw payloads. |
| Notice | Recipient, subject, reason, relevant revision or deadline, availability, delivery state, lease and acknowledgement. Uniqueness must survive a restart. |
| Command receipt | Principal, binding generation, idempotency key, normalized command digest, committed response and time. A different payload with the same key fails. |

A conversation can have many cases. A case can cite multiple events, and a single event can raise several distinct needs. Preserve an explicit case–event link with a stable intent discriminator. Never merge cases solely because display names, email fragments or wording look similar.

## Case lifecycle

```mermaid
stateDiagram-v2
    [*] --> active
    active --> waiting
    waiting --> active
    active --> verifying
    verifying --> active
    verifying --> closed
    closed --> [*]
```

| Transition | Actor and preconditions | Result |
| --- | --- | --- |
| Open | Bound desk with a unique intake intent. | Record the goal and next check. An unresolved business reference permits investigation only. |
| Wait | Owner identifies agency, authorized operator, platform or internal task and a reason. | Preserve an explicit next action and deadline. Silence does not close the case. |
| Resume | Owner rechecks a changed fact, deadline or returned result. | Record the new fact and remaining obligation. Refresh or invalidate stale drafts. |
| Verify | Owner can name the expected outcome and how to verify it. | Collect evidence directly tied to the original goal. |
| Close | Owner supplies a resolution and evidence. Required tasks have passed review. | End case reminders. Independent issue work stays open. |
| New report after closure | Desk checks whether this is an old event or a fresh failure. | Deduplicate a replay. Link a new case to the prior one for a genuine recurrence. |

Every open case must have a next check. A task deadline may shorten it but may never silently postpone an earlier commitment. When multiple tasks exist, retain the earliest outstanding obligation.

## Handoffs

`offered → claimed → returned → accepted`. Only the assigned principal may claim and return. Only the original case owner may accept. A rejection moves the task to `offered` with a reason and a new deadline. Preserve earlier results in history. An overdue offer alerts operations without removing the original owner. Waiting for the owner to review a return also has a deadline.

A claim on a task and a lease for delivering a notice serve different purposes. Expiring a notification lease does not authorize repeating a business action.

## Product issues

A signal can be attached even when the associated case has closed. Group on the affected journey, step, role and failure class. The same wording can indicate different causes. Operations can split or merge signals with an audit reason. Keep raw signal details inside the authorized triage scope.

`triage → investigating → engineering → retest → verified`

- Operations can request more evidence, document an intentional restriction or send a policy clarification to the rule curator. Record the disposition and reason for every non-engineering exit.
- Only operations can release a sanitized brief to engineering. Include the scenario, reproduction, impact counts, expected behavior, workaround and acceptance criteria.
- Engineering supplies a build and test evidence. Independent QA records the role, environment, build and observed outcome. Failure returns to engineering with the failed step. A new release requires a fresh retest.
- Verification notifies the affected desks. Only the desk decides whether the partner needs an update. A recurrence after verification links to the original issue and starts a new investigation.

## Rules and authorization

`candidate → approved → active → retired` with explicit rejection or expiry. One active version per topic and scope. An approval requires a distinct authorized reviewer, current evidence and a bounded scope. Supersession must be atomic. Prevent old pending proposals from silently replacing newer rules. Desks load applicable active rules on the next work cycle. Rule changes never grant tool access or override a read-only restriction.
