# Pilot and rollback

The documentation and implementation phases grant no production access. This is a proposed operator runbook for a later, separately approved trial.

## Before observation

1. Review the [acceptance matrix](acceptance.md), current limitations and role bindings. Select one approved group and a single accountable operator.
2. Record a private baseline of unresolved promises, owner, next step, deadlines, active channel requests, pause flags and known exceptions. Preserve existing channel state and permissions.
3. Provision a separate read-only source and a private storage location. Confirm that no sender, write-capable credential or production approval tool is exposed.
4. Exercise shutdown and recovery against a synthetic copy. Identify the operator who can pause the observer if a boundary is violated.

## Observation

Keep the existing workflow authoritative. Compare the harness's proposed actions to actual outcomes without posting, claiming upstream events or changing live records. Sample missed requests, unnecessary questions, late follow-ups, false urgency, incorrectly merged issues and discrepancies between role views.

At daily review, inspect unresolved commitments and product signals. Distinguish unavailable evidence from a verified defect. Review every proposed engineering brief for identifying details. No automatic publication or routing outside the trusted review queue.

## Stop conditions

Stop observation on cross-group visibility, unexpected writes, unapproved network access, duplicate customer contact, unexplained cursor movement, lost commitments or sensitive data in logs. Preserve the private incident evidence required for investigation.

## Rollback

Stop the observer and scheduler. Disable its bindings and revoke only the observer's read-only access. Verify the original group's ownership, pause state, cursor and existing request references are unchanged. Reconcile outstanding local tasks against the authoritative workflow. Never replay history into a live sender.

## Decision to expand

Compare follow-up reliability, preventable human intervention and time to useful action with the baseline. Require an explicit operator decision on any future transfer of authority. Move one group at a time with exactly one sender and an audited rollback point. Live sending and business writes require a separate design review.
