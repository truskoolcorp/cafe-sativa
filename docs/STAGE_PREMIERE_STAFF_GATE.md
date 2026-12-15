# Stage premiere staff acceptance

Laviche is the floor moderator, not a human account. The automated report lane suppresses only an exact standalone link posted at least three times by the same guest in a short window. Other reports, sensitive questions, and questions without a verified safe answer remain private for the scoped human fallback. Suppression applies to the Stage room display, not the underlying Lounge record or global visibility rights. The message row, its original write guard, and the report audit record are retained. No AI has ban, account, access, or cross-room powers.

Ahnika can answer in the signed-in guest's private Stage text thread before and after her performance. The performance window blocks new Ahnika questions and suppresses an in-flight reply that crosses kickoff. Laviche remains available in text. Neither host volunteers AI or provider details; direct identity questions receive a truthful short answer, and direct production questions may explain the AI-assisted launch while live guests and dates are finalized.

The code PR and its isolated fixtures do not authorize activating `STAGE_PREMIERE_REPORTS_ENABLED` or `STAGE_PREMIERE_HOST_CHAT_ENABLED`. Rehearse against a protected preview with an authorized isolated database and its own server-only client configuration, exact tested build, verified schedule, distinct signed-in guest sessions and room-scoped fallback. Never reuse production credentials just to get a preview to run. Record independent receipts for:

- Before cue: Ahnika answers a normal follow-up and the second guest cannot see the first guest’s private exchange.
- During set: Ahnika is silent, including an in-flight question at kickoff; Laviche still answers in text.
- Moderation: a clear repeated-link report hides the target for both guests, while a normal reported message and a sensitive question go to the private scoped fallback queue. Verify denial for an ungranted reviewer.
- After set: Ahnika resumes conversation; direct AI questions are answered truthfully; normal venue answers do not mention AI. Verify closed-window requests fail and the authorized fallback can complete reviewed interactions.

## Protected rehearsal parity (required before hosted sign-off)

Do not use the ended December 1 event as the hosted test target. The public moderation SQL remains locked to that event's room and window. The protected rehearsal uses the bounded private window only in Preview when `STAGE_STAFF_REHEARSAL_ENABLED=true` and `STAGE_STAFF_REHEARSAL_SUPABASE_REF` matches the authorized isolated project, with the existing private rehearsal switch (and host inbox switch for private Q&A). The legacy paths stay unchanged. A 404 from the ended public event is correct and is not a rehearsal receipt.

For the protected rehearsal, [the isolated answer-write SQL](security/stage-staff-preview-answers.sql) handles both hosts' gated exact-fact and direct AI answers; the initial insert never includes the reply. In the authorized isolated database, an accountable operator can install it and record the exact existing approved preview playback start and end in the single-row `stage_staff_preview.rehearsal_slot` binding. Verify the app and database agree and that only the preview server role can execute the writer before use. Missing/mismatched scope, no valid invite, or a denied server write leaves the question pending. Ahnika cannot answer during playback or carry a pending pre-show answer across kickoff; Laviche can answer inside the full window. The direct answers do not make a model call and do not prove open-ended chat.

Install [the moderator reply writer](security/stage-staff-preview-moderator-answer.sql) after the host answer writer, only against that same isolated database. The preview endpoint never falls back to a direct write. The database checks the bound slot, moderator invitation for the entire window, and the recipient's matching invitation. It rejects a delayed write after closing or a conflicting prior answer. Replies remain attributed to the moderator, not to the performer. The preflight answer permission check now requires both writers.

For moderation, install the PR's report ledger in the same isolated database and then [the isolated report SQL](security/stage-staff-preview-reports.sql), which uses the same slot binding. The isolated preview SQL files are not production migrations. Do not change roles or create invitations to make the test pass. Use the existing private invitations: an active invite covering the full window can submit a report; only its existing `can_draft` moderator can read or dispose of the private queue. A clear repeated-link report suppresses the target display for both viewers without deleting the original Lounge message. Record the separate signed-in viewer and moderator receipts from the protected deployment.

The protected test needs an explicit preview-only room/window binding across the page, report API, host inbox and database gates, using the authorized isolated database. Match it to the existing private rehearsal schedule and room; do not accept a client-provided clock, room override, production credentials, or a flag that can repoint the public event. Preview must fail closed on a missing/mismatched binding, an expired private invitation, or an out-of-scope moderator. Keep the production date, public flags, existing VIP cut, and existing grants unchanged.

Record the exact commit/deployment and separate application session roles before the run. Verify that the report persists in the isolated database and that both viewers see the suppression, while the ordinary-message report and sensitive question remain visible only to scoped staff. Verify the performer is blocked during playback (including at the database write boundary) but can reply on either side, and that Laviche stays available during playback. Neither synthetic tests nor playback-only rehearsal satisfy these checks.

Before opening the rehearsal, run the [read-only catalog preflight](security/stage-staff-preview-preflight.sql) against the authorized isolated database. All four checks must be true. `private_slot_readable_by_server` requires a server-readable slot with no row policies and rejects server privileges to write the slot or attach triggers. The separate protected writers handle staff replies and reports, not schedule changes. `rehearsal_ledgers_protected` requires row-level security on the invitation, private question, and report tables and no row policies on the two server-only ledgers. This checks the catalog, not actual signed-in isolation or write access. Then run the [aggregate slot and roster check](security/stage-staff-preview-roster.sql). Match its `room_id` and both timestamps to the approved preview configuration; take the room UUID for the preflight receipt from that result. Only `before_doors` or `open` can pass, with two attendee-only accounts and one separate scoped moderator whose access extends through the post-show window. A missing room produces no qualifying counts. Neither query returns account identities or proves that anyone signed in. A failed or incomplete preflight is a hold, not authority to install SQL, change the slot, or grant access.

If any required hosted receipt is missing, leave public activation off and report the actual blocker.

### Review one hosted evidence packet

An accountable operator can check the packet offline with Node.js 24:

```sh
node scripts/stage-hosted-staff-evidence.cjs /private/stage-staff-evidence.json
```

The JSON has two top-level fields: `binding` and `packet`. Copy the binding from the approved
preview release record, not from the observation list: `runId`, `environment: "preview"`,
`deploymentId`, `commitSha`, `projectRef`, the configured rehearsal `roomId` (UUID), and UTC
epoch milliseconds `startMs` and `endMs`. Record that same room UUID from the actual
protected preflight and each hosted observation; do not infer it from the deployment or
copy it into an observation that did not establish the room. Earlier packets without
room readbacks remain held.
The packet holds `preflight` (separate catalog, roster, exact binding and protected write checks,
an evidence digest, and observation time), `sessions` (roles `viewerA`, `viewerB` and `moderator`),
and `observations`. The [check list and field names](../lib/events/stage-hosted-staff-evidence.ts)
define the packet schema and valid phases. Record `preflight.binding` from the actual preflight
readback: run, environment, deployment, commit, isolated database, room, and exact cue and end.
A room-only or mismatched preflight stays held. Moderation observations can be taken at any point
while the room is open; the performer timing checks must straddle the exact cue and end.
For an in-flight request that crosses kickoff, retain two distinct Viewer A observations
for the same request: its pre-cue start (`ahnika_inflight_started`) and the block during
playback (`ahnika_inflight_blocked`). Bind both to a separate salted request digest. A
timestamp on the block record alone does not prove the request started before the cue.

Use per-run salted digests for role/account, session and shared subject identifiers, and a
different SHA-256 for each retained observation. The viewers and moderator must be different
accounts, not merely different tabs. Use separate subject digests for the before-set private
exchange, the spam target, the ordinary reported message, and the sensitive question. For
clear spam, first retain separate signed-in readbacks showing the same message visible to
both viewers before the report. Then retain Viewer A's report submission, the scoped
moderator's persistence check, and both viewers' later display checks for the same message.
Keep distinct observation times for the baseline, submission, persistence, and later reads
so their order can be verified. Without a baseline, absence does not show suppression. The submission record
must show which message was reported; the moderator's record must establish why it qualifies
as clear repeated-link spam. Don't
combine the last two in one observation: capture each submission from Viewer A, each queue
entry from the moderator, and Viewer B's separate checks that the ordinary message remains
visible, unscoped review is denied, and the sensitive question is not visible. Bind the saved
moderator answer and both viewers' delivery/isolation observations to that same sensitive
question digest. Keep
source records privately; never include user IDs, authenticators, cookies, message text or
recording URLs in the packet. This tool never contacts the site or database. Its best result
is `ready_for_manual_review`: it checks consistency, not authenticity. An operator must
review the real retained observations and independently confirm the exact approved binding.
After playback, record separate signed-in exchanges for Ahnika's direct identity answer
(`truthful_direct_ai_answer`), Laviche's direct identity answer (`laviche_truthful_direct_ai_answer`),
and a direct question about AI in the production (`truthful_direct_ai_production_answer`).
Review each answer against the wording above. An identity answer cannot stand in for the
production answer, and neither can stand in for a normal venue reply without an AI claim.
Do not use fixture data to construct a packet or substitute a packet for playback, replay,
or final release approval.

The Persona browser QA workflow runs the offline packet-checker regression tests on
every pull request. Its success is synthetic evidence only; it does not confirm an
actual hosted staff session.

## December 4 database readback

Production recorded the Stage premiere report lane as migration `20261203225303`; the repository file is versioned `20261128191753_stage_premiere_report_lane.sql`. Read-only comparison confirmed the deployed bodies of the report, report-state, staff-review and performer-write-gate functions exactly match the repository bodies after trimming leading/trailing whitespace. The three report function grants are visible to `service_role`, not `anon` or `authenticated`, and the performer write trigger is enabled. Do not replay the migration solely because the repository timestamp differs; reconcile migration history through the normal database release review before any future migration operation.

The isolated rehearsal project, checked separately, did not have either preview-only report/answer function or the rehearsal slot table. It had no active viewer or moderator invitations. Installing and validating those pieces in the authorized isolated environment is a separate gate. Production catalog parity is not a signed-in rehearsal, a grant, or authority to turn on public staff features.
