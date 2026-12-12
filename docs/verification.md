# Phase-one verification

The first reviewable slice is commit `893e1bc` on `feat/phase-one` from specification baseline `77463ce`. The complete branch adds M3–M5 on top. Verification ran on macOS arm64 with Node.js 24.22.3, npm 11.19.1, TypeScript 5.9.3 and SQLite 3.54.1. All records were synthetic.

```sh
npm ci
npm run check
npm run replay
npm run replay
```

`npm run check` type-checks the sources and runs the file-backed acceptance tests. The two subprocess replays run with an empty environment and compare output byte for byte. The replay asserts a zero external-effects count.

| ID | Result | Evidence |
| --- | --- | --- |
| A01 | Pass | Original desk persists across thread change and database reopen. Disable and re-enable deny old generations. A13 exercises a renamed display label. |
| A02 | Pass | A second active desk for the same stable conversation is rejected transactionally. |
| A03 | Pass | Guessed case IDs, search, counts, detail history, inbox acknowledgement and pagination cursors stay scoped. |
| A04 | Pass | Missing action or check and caller-supplied ownership are refused. The owner derives from the bound session. |
| A05 | Pass | Identical input after reopen returns the receipt. Conflicting keys fail. Separate worker connections produce one update and one stale revision. |
| A06 | Pass | Reply-only evidence is refused. An outcome observation permits owner closure and ends reminders. |
| A07 | Pass | Concurrent authorized workers commit one claim. A second principal cannot claim it. The case owner stays fixed. |
| A08 | Pass | The service requires evidence or an explicit blocker. Only the owner can review. Rework and accepted evidence remain in history. |
| A09 | Pass | A later task preserves an earlier open deadline. Unaccepted required work blocks closure. |
| A10 | Pass | Two independent scanner processes start after the deadline without a new event. One reminder survives and idle scans make zero model calls. |
| A11 | Pass | Unclaimed offers and unreviewed returns escalate once after grace and reach the correct role. |
| A12 | Pass | SQLite interruption rolls back the task, audit and notice. Lease expiry invalidates stale delivery. Uncertain delivery waits for the original receipt. |
| A13 | Pass | Duplicates, edits, outbound and system noise, an unknown sender, a changed fact and a stale page exercise scoped read-only intake. |
| A14 | Pass | Different causes remain separate. Matching reports combine, and engineering sees an approved brief with counts. |
| A15 | Pass | The desk closes a case while its linked product issue stays active. |
| A16 | Pass | Engineering cannot verify. Wrong-build and wrong-role tests fail. Separate partner and operator projections fail build one and pass build two. A new recurrence links to the verified issue. |
| A17 | Pass | A repeated Los Angeles report window spans UTC midnight with stable counts, carry-over and zero deliveries. An urgent signal appears immediately. |
| A18 | Pass | A curator cannot approve their own candidate or promote a local observation globally. An independent reviewer rejects the candidate. |
| A19 | Pass | A scoped version becomes effective on resume, supersedes the prior rule, expires and can be withdrawn. Permissions stay scoped. |
| A20 | Pass | An SDK client launches the MCP server over stdio, confirms role-specific discovery and tests guessed tools, actor overrides and binding revocation. |
| A21 | Pass | Extra fields are dropped. Redirected, malformed, contradictory and unavailable fixtures preserve the last approved projection and expose degraded freshness. |
| A22 | Pass | Prepared fields carry evidence, missing fields carry reasons, a later source version invalidates the draft and cross-group reads fail. |
| A23 | Pass | HTTP tests cover unauthenticated and cross-origin refusal, literal HTML and same-origin rule review. Chromium checks use 1280×800 and 390×844 viewports, verify no horizontal overflow, and follow the skip link, keyboard sign-in and keyboard approval. |
| A24 | Pass | Locked install, type and acceptance checks, identical offline replays and public-content inspection. |

The CI workflow definition is present for manual use. Hosted CI, live-provider behavior, actual user outcomes and pilot operations are outside this verification. Browser evidence comes from one Chromium environment. The operator view does not claim cross-browser or assistive-technology certification.
