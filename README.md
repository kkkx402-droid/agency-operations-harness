# Agency Operations Harness

**One accountable assistant per conversation. One verifiable outcome per case.**

[中文说明](README.zh-CN.md) · [Architecture](docs/architecture.md) · [Implementation plan](docs/implementation-plan.md) · [Acceptance tests](docs/acceptance.md) · [Contributing](CONTRIBUTING.md)

> **Phase one runs locally with synthetic fixtures.** The SQLite service, read-only readers, scoped MCP, operator dashboard and full replay are available.

## Quick start

Use Node.js 24 LTS (pinned in `.nvmrc`) and the locked npm dependencies.

```sh
npm ci
npm run check
npm run replay
npm run demo
```

Open the loopback URL printed by the demo and enter the generated local sign-in code. The demo and replay each use an isolated temporary database. See the [local runbook](docs/runbook.md) for MCP launch, source contracts and rollback, and [verification](docs/verification.md) for A01–A24 evidence.

Agency Operations Harness coordinates work across support conversations, business systems and product teams. A customer should be able to ask once, get help with the work itself and have someone check back when the next step becomes possible.

Consider a partner who asks whether a document was accepted. The assistant checks the original application, prepares any missing fields it can establish and schedules a follow-up. If the partner had to ask because the portal hid the decision, that creates a second obligation. A product owner investigates it even after the application succeeds.

```mermaid
flowchart LR
  Channel["Conversation event"] --> Desk["Bound agency assistant"]
  Source["Business records"] -->|Scoped facts| Desk
  Desk --> Case["Case · one owner"]
  Case -->|One bounded step| Task["Specialist task"]
  Task -->|Evidence| Case
  Due["Due check or changed facts"] --> Case
  Case -->|Verified progress| Done["Partner can continue"]
  Case -.->|Report obstacle| Issue["Product issue"]
  Issue --> Repro["Role-based reproduction"]
  Repro --> Fix["Engineering"]
  Fix --> QA["Independent retest"]
  QA -->|Failed| Fix
  QA -->|Passed| Learn["Share verified improvement"]
```

## What the first release should prove

- A quiet conversation still gets follow-up. Each open case has an owner, a specific next action and a check time.
- A specialist can complete a step without receiving the full conversation or taking over the customer relationship.
- Multiple cases can reveal one product issue. Resolving a case leaves independent product work intact.
- A restarted worker can resume safely. A duplicate delivery cannot duplicate work.
- The system can demonstrate all of this offline with synthetic records, no paid service, no model credentials and no outbound messages.

## Where to start

| Question | Document |
| --- | --- |
| What is in scope, and how will we know it helps? | [Product brief](docs/product.md) |
| Which assistant owns each decision? | [Role and routing guide](docs/roles.md) |
| Which component stores what? | [Architecture and decisions](docs/architecture.md) |
| Which state changes are valid? | [Data model and transitions](docs/domain.md) |
| What can a session or adapter call? | [Interfaces and safety contracts](docs/interfaces.md) |
| What should the first pull request contain? | [Implementation plan](docs/implementation-plan.md) |
| How do we test and introduce it? | [Acceptance](docs/acceptance.md) · [Pilot and rollback](docs/pilot.md) |
| How should a coding agent work here? | [AGENTS.md](AGENTS.md) |

## Deployment boundary

The proposed first release runs on one trusted host with SQLite, a local scheduler and scoped tools. Integrations read least-privilege snapshots. Sending messages, changing customer records, running production jobs and creating credentials are outside this release. Channel and platform adapters stay replaceable.

**License** · [MIT](LICENSE). Please read the [security policy](SECURITY.md) before sharing a bug report or a trace.
