# Instructions for coding agents

These instructions govern contributions throughout this repository. For the responsibilities of the assistants that run the system, see [runtime roles](docs/roles.md).

## Start here

1. Check the working directory, branch, base revision and uncommitted files. Use the assigned checkout and preserve unrelated work.
2. Read [the product brief](docs/product.md), [architecture](docs/architecture.md), [domain contracts](docs/domain.md) and [interfaces](docs/interfaces.md). Locate the assigned slice in [the implementation plan](docs/implementation-plan.md) and the corresponding [acceptance IDs](docs/acceptance.md).
3. Implement the smallest complete slice with its tests. Keep the default path runnable offline. If an assumption changes a permission, lifecycle or external effect, document the decision before relying on it.
4. Report the actual commands, results, skipped checks and remaining risks. Distinguish proposed, implemented, locally tested and deployed behavior.

## Boundaries that must survive every change

- Phase one operates on synthetic data or explicitly supplied read-only snapshots. Do not connect to a real mailbox, customer account, chat, deployment or scheduler as part of tests. Do not send messages, approve transactions, write business data, or install global hooks.
- Never put customer names, real group IDs, private endpoints, message bodies, screenshots, local machine paths, secrets, databases or authentic logs in source, tests, commit messages, issues or pull requests. Use invented fixtures. Inspect the staged diff and untracked files before publishing.
- The channel provider owns messages and delivery progress. The business platform owns accounts and orders. Persist only scoped work state, permitted projections and opaque references. Never advance an upstream cursor or create a second sender.
- Derive the principal from the trusted host binding. Validate capabilities, tenant, assignment, revision and state in the service on every read and write. The model, tool input, UI and inbound text cannot grant authority.
- A case keeps its original owner. A handoff changes one task. A returned result needs owner review. An engineering submission needs an independent retest. A candidate rule grants no permissions.
- Make mutations transactional and idempotent. Persist notices with state changes. Treat ambiguous external outcomes as requiring reconciliation. Never use a fresh request key to bypass uncertainty.
- Keep roles, prompts and providers replaceable. Essential correctness must be testable without calling an LLM. A scheduled tick with no work should make zero model calls.

## Development and review

Use Node.js 24 LTS and TypeScript for the planned implementation, with SQLite on a local disk. Pin the toolchain, commit the lockfile and add repeatable scripts in the first implementation PR. The documentation baseline has no install or test commands yet.

For each change, run the checks that exist at that revision. Once bootstrapped, the expected clean-clone checks are `npm ci`, `npm run check` and `npm run replay`. Include a deterministic clock, file-backed restart tests, denial tests and synthetic adapter fixtures. A passing in-memory happy path alone is insufficient.

Use a focused feature branch. Keep pull requests reviewable, link requirement IDs and update the document that owns changed behavior. Do not merge your own work or switch live traffic as part of implementation. Keep the README accurate about what can be run today. If adding an adapter, document the minimum input, filtering, failure mode, deduplication key and rollback.

## Source of truth

- Product outcomes and non-goals → [product](docs/product.md)
- Role responsibilities and escalation → [Runtime roles](docs/roles.md)
- Invariants, transitions and records → [domain](docs/domain.md)
- API, MCP and adapter contracts → [interfaces](docs/interfaces.md)
- Delivery order and exit criteria → [plan](docs/implementation-plan.md) and [acceptance](docs/acceptance.md)
- Operator rollout → [pilot](docs/pilot.md)

Run public-data checks on documentation too. Security reports follow [SECURITY.md](SECURITY.md).
