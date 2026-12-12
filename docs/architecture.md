# Architecture and design decisions

The harness owns work across conversations. Existing providers remain authoritative for their own facts.

```mermaid
flowchart TB
    subgraph Inputs["Read-only sources"]
      C["Conversation snapshot"]
      B["Business task snapshot"]
      T["Clock"]
    end
    C --> I["Validate binding and normalize references"]
    B --> I
    T --> S["Due-work scanner"]
    I --> D["Domain service"]
    S --> D
    M["Session host and scoped MCP tools"] --> D
    U["Local operator view"] --> D
    D --> A["Authorization and transition checks"]
    A --> DB[("SQLite · cases, work, events, notices")]
    DB --> Q["Durable inbox by principal"]
    Q --> M
    DB --> R["Review queue and internal daily digest"]
```

## Ownership

| Component | Owns | Must not do |
| --- | --- | --- |
| Conversation adapter | Validate source and group references, select incoming events, expose a stable source pointer. | Send, acknowledge upstream consumption, change channel ownership or copy chat history. |
| Business adapter | Project approved IDs, status, source version and observation time from an authorized read. | Infer approval from a status label, expose secrets or submit changes. |
| Domain service | Authorize commands and scoped reads, apply transitions, check optimistic revisions and record evidence. | Trust an actor ID supplied by a model or accept arbitrary tools from source text. |
| SQLite | Bindings, commitments, task results, signals, issues, rule versions, notices, request receipts and audit history. | Become a second customer database or source-message store. |
| Scheduler | Find due work and create deduplicated notices for a role. | Make semantic decisions, contact a customer or launch a model on idle ticks. |
| Session host | Bind a stable principal to a thread, expose permitted tools, consume work and return explicit decisions. | Treat a completed model turn as a completed business task. |
| Operator view | Show overdue work, handoffs, permissions, provenance, release checks and daily triage. | Bypass the service layer or impersonate specialists against operator data. |

## Implementation shape

Use TypeScript and a pinned Node.js 24 LTS toolchain. SQLite on a local disk keeps deployment small. Use a supported driver, foreign keys, schema migrations, bounded busy handling and short transactions. An injected clock and ID source make replay deterministic. Avoid network calls while holding a database transaction.

Proposed module seams are domain, persistence, scheduler, session tools, adapters, operator interface and synthetic tests. The service should accept a trusted principal and validated command. A CLI, MCP server and local HTTP view are thin callers of the same service.

## Event processing

1. Resolve the active conversation binding and its generation. Refuse ambiguous, unknown or disabled targets.
2. Filter outgoing traffic and system noise. Record a stable event reference and a scoped review notice in one transaction. A repeated event is a no-op. An edit is a new revision of the same source.
3. The desk decides whether to attach to a case, open one, defer for a specific reason or skip. If the matching business object is ambiguous, request review. No automatic reply follows ingestion.
4. A validated command atomically records the state change, an audit entry, resulting notices and a replayable receipt. Return the committed result to the caller.
5. Consume each notice against current state. A scheduled or returned task may already be obsolete. Mark obsolete notices superseded without executing their old instructions.

## Reliability decisions

- **Session lifetime.** Keep a logical desk independent of its provider thread. Store a reference and generation. Persist work before attempting delivery. A restarted host resumes from a checkpoint and re-reads the inbox. Never launch a second concurrent turn for one desk.
- **Concurrency.** Use revision checks on writes, a single active claim per task and a leased delivery per principal. Use database uniqueness for intake and reminder deduplication. Guarantee local atomicity, not exactly-once external delivery.
- **Downtime.** Scan for all overdue records at startup. When a lease expires after a worker may have acted, reconcile known receipts. If the result is ambiguous, preserve the original request and mark it for review.
- **Data boundaries.** Bind every scoped query, including counts, history, search, reports, notifications and error responses. Support staff see only the minimal task. Cross-agency reports and engineering briefs contain no private examples.
- **Operations.** Store timestamps in UTC. Use a configured time zone for daily windows. Track the last successful scan, adapter freshness, stale claims and failed deliveries. Do not claim source completeness from a partial page.
- **Scale.** Start with one service and one scheduler on a trusted host. A second scheduler must be harmless. Revisit distribution only if measured queue delay or lock contention warrants it.

## Trust boundary

An operator with direct database or process access is trusted. A model is a scoped client. Run model-facing tools without unrestricted shell access, alternate credential stores or a path to the operator database. If separate local users cannot be trusted, isolate the service account and expose only an authenticated narrow broker before any pilot. See [security](../SECURITY.md).
