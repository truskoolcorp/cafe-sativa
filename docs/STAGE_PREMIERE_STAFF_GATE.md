# Stage premiere staff acceptance

Laviche is the floor moderator, not a human account. The automated report lane suppresses only an exact standalone link posted at least three times by the same guest in a short window. Other reports, sensitive questions, and questions without a verified safe answer remain private for the scoped human fallback. Suppression applies to the Stage room display, not the underlying Lounge record or global visibility rights. The message row, its original write guard, and the report audit record are retained. No AI has ban, account, access, or cross-room powers.

Ahnika can answer in the signed-in guest's private Stage text thread before and after her performance. The performance window blocks new Ahnika questions and suppresses an in-flight reply that crosses kickoff. Laviche remains available in text. Neither host volunteers AI or provider details; direct identity questions receive a truthful short answer, and direct production questions may explain the AI-assisted launch while live guests and dates are finalized.

The code PR and its isolated fixtures do not authorize activating `STAGE_PREMIERE_REPORTS_ENABLED` or `STAGE_PREMIERE_HOST_CHAT_ENABLED`. Rehearse against a protected preview with an authorized isolated database and its own server-only client configuration, exact tested build, verified schedule, distinct signed-in guest sessions and room-scoped fallback. Never reuse production credentials just to get a preview to run. Record independent receipts for:

- Before cue: Ahnika answers a normal follow-up and the second guest cannot see the first guest’s private exchange.
- During set: Ahnika is silent, including an in-flight question at kickoff; Laviche still answers in text.
- Moderation: a clear repeated-link report hides the target for both guests, while a normal reported message and a sensitive question go to the private scoped fallback queue. Verify denial for an ungranted reviewer.
- After set: Ahnika resumes conversation; direct AI questions are answered truthfully; normal venue answers do not mention AI. Verify closed-window requests fail and the authorized fallback can complete reviewed interactions.

## Protected rehearsal parity (required before hosted sign-off)

Do not use the ended December 1 event as the hosted test target. The public report handler and all three moderation SQL functions are locked to that event's room and December 1 window. The private rehearsal does not yet enable Stage reports. With the existing private rehearsal and host inbox switches enabled in Preview, the staff inbox uses the full bounded window only when `STAGE_STAFF_REHEARSAL_ENABLED=true` and `STAGE_STAFF_REHEARSAL_SUPABASE_REF` matches the authorized isolated project. The legacy preview path stays unchanged. Automated Ahnika answers in the new lane are intentionally held until the database also enforces the private performance boundary; report suppression still needs its preview integration. A 404 from the ended public event is correct and is not a rehearsal receipt.

The protected test needs an explicit preview-only room/window binding across the page, report API, host inbox and database gates, using the authorized isolated database. Match it to the existing private rehearsal schedule and room; do not accept a client-provided clock, room override, production credentials, or a flag that can repoint the public event. Preview must fail closed on a missing/mismatched binding, an expired private invitation, or an out-of-scope moderator. Keep the production date, public flags, existing VIP cut, and existing grants unchanged.

Record the exact commit/deployment and separate application session roles before the run. Verify that the report persists in the isolated database and that both viewers see the suppression, while the ordinary-message report and sensitive question remain visible only to scoped staff. Verify the performer is blocked during playback (including at the database write boundary) but can reply on either side, and that Laviche stays available during playback. Neither synthetic tests nor playback-only rehearsal satisfy these checks.

If any required hosted receipt is missing, leave public activation off and report the actual blocker.
