# Phase-one local runbook

## Install and replay

Use Node.js 24.22.3 from `.nvmrc` and npm 11.19.1. Node runs the TypeScript sources directly and uses its built-in SQLite driver.

```sh
npm ci
npm run check
npm run replay
npm run demo
```

The replay uses a fixed clock and a temporary file-backed database. It reports expected and observed values and exits nonzero on a failed invariant. A clean replay shows `External effects | expected=0 observed=0`. Only installation needs access to the package registry.

Open the printed `127.0.0.1` URL and use the sign-in code from the same terminal. The synthetic dashboard uses a private temporary directory and a fixed fixture clock. Cases can be filtered by goal, agency, owner and state. The detail view shows the next action, deadline, history, handoffs and linked issues. Queues show work awaiting claim, owner review, retest, triage and rule review. Rule approval or rejection requires a reason. Daily review distinguishes draft findings from approved briefs. Health reports the last successful scan and source freshness. The browser session ends when the dashboard process stops.

## Launch a bound MCP process

Initialize a separate synthetic SQLite workspace once.

```sh
mkdir -p .local
node src/cli.ts init .local/synthetic.sqlite
node src/cli.ts scan .local/synthetic.sqlite
```

Use [the sample stdio configuration](../examples/mcp.synthetic.json) in a host whose working directory is the checkout. If the host uses another working directory, set the script and database paths in its private configuration. The trusted launcher chooses the principal at process start. Example principals include `desk-north`, `desk-west`, `operator`, `qa`, `curator` and `engineering`. Model clients should receive the tool connection only. Run one host delivery loop per principal through the service lease. Keep database and process access with the trusted operator.

A new work context reads current permissions, the role procedure, applicable approved rules and a page of the inbox. Use `nextCursor` on the same connection to read further pages. Acknowledge a notice after processing it. Lease expiration after delivery started holds the original command key for reconciliation. A committed receipt for that key and binding generation can resolve the hold. An ambiguous outcome stays in the inbox for review.

The host registry is configured through the trusted `configure` operation. A change to the enabled flag requires a larger binding generation. Disabling a binding takes effect in existing connections. Changing a thread or model profile preserves the desk identity. For a separately prepared local database, `node src/cli.ts dashboard DATABASE OPERATOR` binds an enabled operations principal to the loopback dashboard. The dashboard scans on startup and every 30 seconds. The `scan` command runs one check and exits.

## Read-only snapshot contracts

The trusted host passes plain objects to the readers. [Synthetic fixture constructors](../src/snapshots.ts) show complete examples. Neither reader opens a network connection. The host profile fixes the provider and the allowed source assignments. Source events cannot change the host profile.

| Reader | Minimum snapshot input | Filtering and deduplication |
| --- | --- | --- |
| Channel | Status 200, UTC observation time and entries with conversation, event ID, positive revision, observation time, direction, kind, sender class and optional attachment references. | A bound partner message creates a notice. Unknown senders in a bound group go to review. A granted conversation with no active desk creates an opaque operations notice. Outbound, system and out-of-scope entries are ignored. The key is provider, stable conversation, event and revision. Edits supersede older notices and retain the original intent identity. Message bodies and display names are dropped. |
| Platform | Status 200, UTC observation time and entries with agency, business ID, positive revision, observation time and approved status. The projection also accepts application type, next step and due date. | Business IDs must match the operator's agency grants and any prior provider or agency assignment. Repeated versions preserve the installed observation. Older revisions are ignored. Changed facts wake cases with that exact agency and business reference. Unapproved fields are dropped. |

Each import accepts up to 1,000 entries and commits the page atomically. Malformed, redirected, unavailable, stale or contradictory snapshots preserve the previous projection and mark the source degraded. A page may omit records. Missing fields remain explicit in a draft, with provenance on known fields. An identical draft command retry returns its original receipt. Use `read_draft` to resolve the current status before relying on a draft. A superseding source revision invalidates it, and degraded sources prevent fresh preparation. There is no draft submission tool.

## Stop and roll back

Stop a demo, dashboard or foreground scanner with Ctrl+C. The demo removes its temporary database on normal exit. For a persistent workspace, stop the scheduler and MCP clients, preserve an authorized backup if retention permits, then remove only the synthetic workspace and its SQLite sidecars. Repeat the demo with a fresh directory to reset the fixture.

Disable a reader by stopping its caller. Previously observed facts remain visible with freshness metadata, and open items retain their commitments. Disable a binding through the host registry to revoke session access. After a schema migration, restore a matching pre-upgrade database backup before running an earlier binary. A later pilot requires a separate decision and the [pilot rollback procedure](pilot.md).

## Scope of the implementation

The repository includes a manual CI workflow with read-only repository permissions. Local checks and the browser verification cover synthetic behavior. The hosted workflow has no automatic trigger. There are no live provider clients, external delivery paths, model provisioning or remote deployment. Snapshot and retest fixtures are authored locally, so observed behavior says nothing about an actual provider or partner outcome. Reviewed engineering briefs retain text approved by operations. Identifier checks help catch known sensitive references, and the reviewer remains responsible for the text.
