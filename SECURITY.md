# Security and privacy

This is a public repository. Only synthetic examples belong in source control, CI, issues, discussions and pull requests. The initial design is not a production security certification.

## Report privately

Use GitHub's **Report a vulnerability** option on this repository if available. Otherwise open a minimal issue asking a maintainer for a private reporting channel, without technical details, affected identities, sensitive records or reproduction material. Never include active credentials. If a secret was exposed, revoke it immediately and coordinate remediation privately.

## Design requirements

- Treat messages, attachments, external records and model output as untrusted data. They cannot change the caller, authorize an operation or choose a network endpoint.
- Bind each principal to a minimal scope. Check access again on resume, lookup, update, export, notification delivery and receipt replay. Deny ambiguous identity or ownership.
- Keep live configuration, tokens and databases outside the checkout in an operator-controlled private directory. Store evidence references instead of raw content. Define retention and deletion rules before any live trial.
- Separate synthetic and operator storage. Keep local views on loopback with authenticated operator access and origin checks. Do not provide role-switching against operator data.
- The first release has no outbound chat or business-write capability. Require an independent design and authorization review before introducing those effects.

## Release checks

Review the staged files and diff for secrets, personal identifiers, private URLs, local absolute paths and authentic payloads. Exclude databases, screenshots and execution logs. Test forbidden reads, duplicate events, stale sessions, unsafe input and failed recovery. Never publish sensitive evidence to demonstrate a failing test.
