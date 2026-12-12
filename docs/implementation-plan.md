# Phase one implementation plan

**Baseline** · Specification only. Start from the published documentation commit. Work on a dedicated feature branch. No production credentials, customer data, active automations or external communications are needed.

## Milestones

| Slice | Depends on | Deliverable | Exit criteria |
| --- | --- | --- | --- |
| M1 · Case ownership | None | Project setup, migrations, role registry, two synthetic desks, scoped case commands and an audit trail. | A01–A06 on a fresh and reopened database. |
| M2 · Reliable handoffs | M1 | Task claims, results, owner review, durable notices, due scanner, startup recovery and a fake clock. | A07–A12 including a race between two workers. |
| M3 · Read-only intake | M1–M2 | Synthetic channel and platform readers, source links, draft preparation, scoped MCP server and a sample launch profile. | A13, A20–A22. No external effects. |
| M4 · Product feedback | M2–M3 | Separate signals and issues, operator grouping, redacted engineering briefs, QA retest, versioned rules and local daily digest. | A14–A19. Fix rejection and rule rejection demonstrated. |
| M5 · Operator experience | M1–M4 | Local dashboard, replay driver, basic health display, CI, public setup guide and release evidence. | A23–A24 plus the full regression matrix. |

M1 and M2 form the first reviewable vertical slice. Complete later slices in dependency order. A milestone is complete only when the corresponding checks are reproducible. Record the commit and evidence instead of estimating percentage complete.

## First implementation PR

1. Pin a supported Node.js 24 LTS toolchain and TypeScript. Add a package manifest, lockfile and scripts for type checking, tests and offline replay. Use a temporary database per test.
2. Create schema migrations, typed IDs, an injected clock, trusted session bindings and a service-level authorization policy. Reject ambiguous bindings at startup.
3. Exercise one fictional request from initial intake through a simulated scoped lookup, a planned follow-up and evidence-backed closure. Include a second agency with a similar request to prove isolation.
4. Add the specialist task loop. Require a dedicated actor for each step. Record case and task changes, notices and idempotency receipts atomically.
5. Advance a fake clock beyond the due time, run two scans, stop the process and reopen the same database. Demonstrate exactly one notice for that occurrence and escalation after the grace period.
6. Update the quick start to match the delivered commands. Report passing acceptance IDs, remaining IDs, known limitations and any schema changes.

## Follow-on implementation notes

### M3 · Intake and session tools

- Use synthetic fixture formats documented alongside each adapter. Keep normalized input and trusted identity separate. Allow the test harness to simulate an interpretation of a message without giving inbound text command authority.
- Bind a server process or broker session to one principal. Exercise it from an actual MCP client over stdio. Enforce isolation even for guessed tool calls and direct service requests.
- Supply a local launch example for a session host. Load shared guidance, the bound role procedure and applicable approved rules on resume. Test rule changes without restarting a process. Credentials and live thread references belong outside Git. A host can poll the inbox. Automatic production wake-up is not a phase-one requirement.
- Expose allowed existing data and prepare an action draft. Include a reason for every unresolved field. Revalidate on source changes.

### M4 · Product and knowledge

- Capture independent signals from two agencies, merge only after confirming the same blocked step, then route one sanitized issue. Preserve counts, contributing references and triage history.
- Include a failing retest followed by a passing retest on a later build. No change to the original case is implied.
- Demonstrate a scoped rule proposal, independent approval, supersession and withdrawal. The next role context reads the effective version.
- Render an internal digest for a chosen date and time zone. Include overdue work and unresolved carry-over. No publishing or messaging integration.

### M5 · Operator view and packaging

- Bind to loopback. Provide a clearly marked synthetic demo using storage isolated from normal operation. Protect operator data, require same-origin authenticated mutations and escape untrusted output.
- Show open, waiting, overdue and verifying cases. Filter by agency, owner and status. A detail view shows business reference, next action, due time, timeline, linked handoffs and product issues.
- Provide queues for unclaimed work, returned results, pending rule reviews and independent retests. The daily view distinguishes draft findings from approved briefs. Include empty, stale and error states.
- Verify keyboard navigation, readable contrast and narrow screens. Document one clean-clone demo, tests, current limitations and rollback. CI must use only synthetic data and least-privilege repository permissions.

## Definition of done

A new contributor can clone the public repository, install locked dependencies, run checks and replay the scenario without secrets. Two simultaneous sessions cannot cross scopes or duplicate a claim. A process restart cannot lose a due commitment. A resolved request leaves its linked issue open until QA verifies a build. An operator can identify the owner and next action for every open item.

**Out of scope** · Live group migration, production writes, customer messaging, automatic model provisioning, cloud hosting and automatic deployment. See [pilot](pilot.md) for the separate decision to observe a real group.
