# Café Sativa Metricool queue audit

Use the read-only audit to surface provider-side automatic posts, both pending
and reported published, without a matching approved delivery reference. It does not publish,
edit schedules, renew connections, or verify that anything is public.

1. Export a bounded date range from Café Sativa’s Metricool planner (brand
   `7605217`, timezone `America/Chicago`). Save its records as `data` with that
   top-level `brandId`. Include the recently elapsed delivery window as well as
   upcoming posts; where the planner returns published records, retain them.
   Do not widen the audit to other brands.
2. Separately export trusted, recorded Café Sativa delivery approvals and their
   provider binding for the same scope as
   `{"brandId":"7605217","data":[{"brandId":"7605217","postId":"12345","postUuid":"-123","networks":["facebook"],"captionHash":"<approved SHA-256>","scheduledAt":"2026-12-19T19:00:00Z"}]}`.
   The example time and identifiers are illustrative. Require independent brand
   evidence per row: the legacy corporate delivery worker is not Café approval.
   Use the lowercase SHA-256 of the exact approved UTF-8 caption (no trimming)
   and the approved UTC instant at whole-second precision (Z or .000Z).
   Never derive those fields from the planner. Older ID-only matches are
   `approval_unconfirmed`. A changed caption or time is flagged separately;
   a repeated Chicago fall-back hour is ambiguous even if the local time matches.
   Include only rows with an actual recorded approval and independently recorded
   IDs and approved networks. Do not copy IDs from the planner to manufacture a
   ledger lookup. Use an empty array only after verifying no matching approvals
   are recorded; a failed ledger export is not an empty ledger.
3. Run `node scripts/cafe-metricool-queue-audit.cjs approved-ledger.json planner-export.json`.
   Findings contain only the planner ID, channel, Chicago schedule, and result.
   Review missing, mismatched, ambiguous and unconfirmed references before any
   release decision. `provider_reported_published_` findings use the same
   approval comparison after the channel reports publication. Investigate an
   unmatched published result as a reconciliation exception, preserve the
   provider receipt separately, and do not backfill approval from a publication
   receipt. Never treat the prefix as independent confirmation of public access
   or use it to resubmit. Unknown provider states require independent verification for
   that channel; they do not suppress findings for other channels. Records with
   missing auto-publish flags or invalid calendar fields are unconfirmed, not
   cleared. A separate campaign may have its own approval path; absence
   from this ledger is not proof of unauthorized activity.

A matching reference is not content QA or proof of publication. The text check
covers the planner's shared text only. Always verify the exact asset, any
network-specific overrides, destination account, timing and approval separately.
Use the existing Stage publication receipt check for the Facebook and Instagram
canary. No queue item is held or published by this audit.
