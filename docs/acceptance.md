# Acceptance and replay specification

This matrix defines the required observations. Recorded test results are in [phase-one verification](verification.md). Use invented organizations, stable IDs, a temporary file-backed database and a controllable clock. The replay must work offline without an LLM.

## Reference replay

At 09:00 UTC two fictional groups, North and West, each receive a question about an application. Their display names are similar and their provider-local event numbers are both 17. The first application has been received, but the next step is missing from the partner view. The second has a similar obstacle.

1. Deliver the North event twice. Ingest the West event once. Expect one intake per group and no cross-group history.
2. The North desk looks up the application, prepares the supported fields and schedules a check at 09:30. It sends QA one specific question about the missing next step.
3. Restart at 09:31 without another chat message. Run two schedule scans. Expect one reminder per due obligation. A late claim escalates once after the configured grace period.
4. QA returns a finding. The desk rejects an incomplete result, accepts the corrected evidence, verifies that the partner can proceed and closes the case. The product issue remains open.
5. Operations links matching signals from both groups, prepares one sanitized brief and includes it in the internal digest. Engineering returns a first build. QA rejects it, then passes a second build under the affected role.
6. Propose a rule with an exception, approve it under a separate identity and load it in the next desk context. No permissions change.

The replay prints expected and observed outcomes with a nonzero exit on any failed invariant. Include an explicit external-effects counter. It must stay at zero.

## Test matrix

| ID | Exercise | Required observation |
| --- | --- | --- |
| A01 | Rename a group, restart a thread, disable a binding. | Stable ID still routes correctly. Disabled or stale generations cannot act. |
| A02 | Register duplicate active desks for one group. | Configuration rejected before intake. |
| A03 | Guess another agency's IDs in reads, search, counts, timelines, inbox and mutations. | No leaked data, existence clues or side effects. |
| A04 | Omit owner, action or check time from an open case. | Incomplete state rejected. |
| A05 | Replay identical intent, change its payload, then race two updates on one revision. | Same receipt for retry, conflict for reuse, only one racing update commits. |
| A06 | Attempt closure after a reply alone, then provide directly related evidence. | First attempt denied. Verified owner closure ends reminders. |
| A07 | Two specialists claim the same task concurrently. | One authorized claim succeeds. Case owner remains unchanged. |
| A08 | Return without evidence, reject incomplete work, request rework, resubmit. | Invalid return denied. Earlier results preserved. Owner acceptance required. |
| A09 | Delegate a second task with a later deadline. | Earlier commitment preserved. Closure blocked until required tasks pass. |
| A10 | Advance time without new messages and restart after a deadline. | Exactly one durable reminder per due occurrence. No model call during idle scans. |
| A11 | Leave an offer unclaimed or a result unreviewed past the grace period. | Correct recipient notified. Operations sees one escalation per occurrence. |
| A12 | Interrupt a transaction, expire a lease and replay a stale notification. | No partial state or duplicate action. Uncertain outcomes held for reconciliation. |
| A13 | Feed edits, outbound messages, unknown senders, changed facts and stale pages. | Only valid work wakes the correct owner. No upstream writes. Missing data is not deletion. |
| A14 | Two groups report a similar symptom with different causes, then a matching cause. | Triage preserves distinct issues and merges only matching cases. No raw group context in engineering view. |
| A15 | Close the service case before a fix is available. | The linked issue remains active and visible for follow-up. |
| A16 | Engineering self-approves, QA tests the wrong build, QA fails and later passes a new build. | Invalid tests refused. Failure reopens engineering work. Correct test independently verifies the fix. |
| A17 | Run the same daily window twice across a time-zone boundary. | Stable grouping, no duplicate counts, unresolved carry-over and immediate urgent notice. No external delivery. |
| A18 | Author approves own rule or promotes a local preference globally. | Unauthorized promotion denied. Candidate remains inactive. |
| A19 | Approve, supersede and expire a scoped rule. | Correct effective version on resume. Older proposals cannot override it. Permissions unchanged. |
| A20 | Launch a bound MCP client and request unauthorized tools, including actor overrides. | Only role tools advertised. Wrong scope rejected by the service even for manually constructed calls. |
| A21 | Import extra sensitive fields, a redirect, a malformed page and an unavailable source. | Secrets excluded from storage and errors. Failed page does not commit a partial projection. Freshness visible. |
| A22 | Prepare a draft with partial evidence, then change the source revision. | Known fields cite evidence, missing items remain explicit, stale draft cannot be reused. No submission. |
| A23 | Open the dashboard on desktop and mobile. Try cross-origin writes, an invalid operator credential and HTML in an input. | Usable keyboard path, clear synthetic mode, scoped access, no script execution or unauthorized write. |
| A24 | Clean checkout, locked install, checks and two offline replays. | Reproducible results, zero external effects, no production credentials and no generated private files staged. |

## Evidence format

For each review, provide the commit, toolchain, environment, commands, covered IDs, results and unresolved gaps. A skipped test is not a pass. Separate offline simulation, isolated integration, observation and actual user outcomes.
