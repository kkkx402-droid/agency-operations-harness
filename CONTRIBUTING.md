# Contributing

For phase-one changes, start with the [implementation plan](docs/implementation-plan.md) and [engineering instructions](AGENTS.md).

## Proposing work

- Describe the user outcome, current behavior, expected behavior and a minimal synthetic reproduction. Identify the relevant acceptance IDs.
- Prefer a focused pull request. Explain any changed permission, data retention, external effect or state transition.
- Use fictional examples that cannot be traced to a real customer. Avoid screenshots, logs and exports from live systems.
- Keep documentation links relative and examples provider-neutral. Update the source document for a decision instead of copying it into multiple guides.

## Reviewing work

Include the tested revision, commands, outcomes, skipped checks and rollback notes. Review tenant isolation and failure recovery alongside the successful path. If your change introduces a dependency, document its purpose and commit the lockfile. Keep secrets and private configuration out of CI.

Use the pinned Node.js toolchain. Run `npm ci`, `npm run check` and `npm run replay` on a clean checkout. Check relative links, JSON examples, diagrams, Markdown tables and the staged diff.

By submitting a contribution, you agree that it is available under the [MIT license](LICENSE). Report sensitive findings using [SECURITY.md](SECURITY.md).
