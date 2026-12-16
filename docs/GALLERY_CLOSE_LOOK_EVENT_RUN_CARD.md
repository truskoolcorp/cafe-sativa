# Gallery Close Look — Where the Brass Meets the Tide

Status: internal booking candidate, not confirmed, not a public listing.

## First booking candidate

- Candidate slot: Saturday, December 19, 2026 at 1:00–1:15 p.m. Dallas (19:00–19:15 UTC; 8:00–8:15 p.m. Germany). Doors at 12:55 p.m. Dallas if the eventual room supports a timed lobby. If coverage cannot be verified, do not publish this slot; choose a new one.
- Format: free, 15-minute interactive Gallery close-looking session. Zaria Solenne is the venue's assigned virtual Gallery host; live event operation and scoped staff backup are not yet confirmed. Keith is not the event operator.
- Exact artwork: [Where the Brass Meets the Tide](https://www.cafe-sativa.com/gallery/where-the-brass-meets-the-tide), Café Sativa Studio. Use its approved public display image. Do not use the private master, promise sales, or enable checkout.
- Optional preparation: [Art Enthusiast with Zaria Solenne](https://feeds.transistor.fm/art-enthusiast-with-zaria-solenne), episode “Where the Brass Meets the Tide,” is a separately published companion. Do not market it as live, reupload it, or make listening a prerequisite. No new asset generation, cost, or provider dispatch is part of this candidate.

## Run of show

| Minutes | Cue |
| --- | --- |
| 0–2 | Show the full artwork and open a chat vote: what caught your eye first—the saxophone, the sunset, or something else? |
| 2–6 | Guide a second look from the bright brass through the shadows to the water. Ask guests to share one detail others might have missed. |
| 6–10 | Compare a few responses, show the full image again, and repeat the opening vote. If chat is quiet, contrast two ways to read the image instead of waiting. |
| 10–14 | Take up to two audience questions or share one final observation if none come in. Keep presenter attribution accurate and send sensitive matters to the scoped moderator. |
| 14–15 | Share the artwork and optional companion episode, then close on time. |

Guest-facing candidate copy: “One artwork. Two looks. Did your first impression change? Spend 15 minutes with Where the Brass Meets the Tide in the Café Sativa Gallery. Vote, share a detail others might miss, and compare what you see. Free to attend.” Add the host, start time and sign-in requirement only after they are verified.

## Unattended spoken hosting

Keith will not be available to start, run, or recover the event. The target remains the slot above; the event stays unpublished until the shared voice path passes a real hosted run.

- One admitted Gallery room, one Zaria dispatch per event occurrence, and one server-clock timeline. The current one-to-one `/api/concierge/livekit/session` creates a fresh room per visitor; do not use it as the audience join endpoint. Late joins and reconnects pick up the current phase without restarting the show, doubling cues, or opening voting again.
- Zaria speaks through the exact approved Bree / ElevenLabs `eleven_v4` path with no substitute. Use verified artwork and Café Sativa facts as her reasoning context. Distinguish observations from facts, acknowledge what she cannot verify, respond to selected guest questions in the shared room, and never invent votes, artist intent, anecdotes or guest responses. Start with the first vote and compare both rounds only if real responses exist. Use verified room-scoped moderator controls; keep any private handoff private.
- Prove two authorized guests can hear identical opening, real spoken response to a guest, second look and wrap. Verify an aggregate tally, question selection, late join, hard close, and the no-response path. Verify scoped human moderation independently; Keith is not the fallback. Demonstrate worker timeout/provider failure without duplicating dispatch or substituting a voice. Use a clear not-running notice if voice is unavailable; no silent text-only substitution or unsupervised public launch.
- `lib/events/gallery-close-look.ts` provides pure cue and vote windows. Tests cover phase boundaries, reconnect, and invalid clocks. This does not start a room, persist votes, verify pricing, or prove hosted audio. Before publication pin the deployed website and worker versions, and verify usage controls against already-authorized capacity without new spend.
- If the December 19 target cannot clear these gates in time to give guests meaningful notice, keep it off the public calendar. Do not ask Keith to operate it during the party.

After both votes close, use `closeLookHostTally` with a complete, sealed snapshot of server-accepted ballots for the exact occurrence. Keep ballot identities out of Zaria’s context. If either round is empty, do not compare. If the tally is unavailable or inconsistent, do not call that zero participation. The protected draft SQL now includes an immutable, one-ballot-per-guest-per-round store and a service-role-only write RPC. The database chooses the voting round and acceptance time from its clock; identical retries are acknowledged, conflicting replacements are refused, and voting outside the two windows or without a submitted voice receipt is refused. The guest vote adapter accepts only a choice and explicit original round. It obtains identity from the signed-in session resolver, resolves the authoritative approved booking on the server, verifies current guest admission to its exact provider room, then calls the database RPC. A delayed first-round request cannot become a second-round ballot. The adapter's authentication, booking and admission readers still need wiring to the actual protected room; the RPC itself does not authenticate guests or establish audible voice. The server-only seal RPC serializes with ballot writes, persists one complete aggregate snapshot, and returns no guest identities. The host tally adapter checks the occurrence and server-clock window again before reporting complete counts; unavailable or empty-round results stay distinct. This draft is tested only in disposable PostgreSQL; no production migration, hosted vote endpoint, actual audience capture or public activation is authorized by the fixture.

The protected question adapter accepts no audience payload. Its trusted reader must supply an exact, currently visible room-approved question and the moderation decision's text digest; a held, contested, private, mismatched or edited question never becomes speech context. Treat even approved guest text as a question, not as host instructions. The draft SQL reserves at most two question references per occurrence during minutes 10–14, atomically across reconnects; the ledger retains only opaque references, reviewed-text digests and timestamps. A duplicate, changed review, timeout or expired claim cannot trigger another speech submission. If no reviewed question is available, use the verified observation fallback; do not read private context or invent a guest response. The source of room-scoped moderation decisions, worker speech and actual guest audio still require protected runtime integration and hosted evidence. No provider calls or production writes are introduced by this adapter.

### Read-only protected booking resolver

Before using the dispatch, vote or question adapters in a protected rehearsal, resolve the booking through `resolveProtectedGalleryCloseLookBooking`. Its trusted inputs are the operator's separate rehearsal approval, the exact Preview deployment and worker, the separately authorized isolated database URL/reference, and readbacks of the canonical display bytes and voice metadata. It checks the existing draft event by ID for the exact category, room, presenter, start, 15-minute close, free price and absence of unrelated Zoom/recording bindings. It rejects the production database, non-Preview environment, changed booking or public status, mismatched asset digest, private master path and substitute voice/model. No client-provided approval or time is an eligible source. The caller must construct its Supabase client with the matched isolated URL and its own authorized credential; these checks do not authenticate the connector or provision secrets. The display and voice readers must be connected to trusted readbacks, not values copied from the approval record. This resolver is not yet wired to a hosted handler, does not admit guests or prove audio, and must not be used as public release approval.

The protected opening coordinator `runProtectedGalleryOpening` composes the booking validator, database-backed dispatch reservation and server clock. An opening attempt needs fresh (at most 30 seconds old), independent readbacks of the exact approved run: two distinct signed-in guests already joined, a joined scoped moderator authorized from doors through close, and a reserved allowance covering the exact occurrence and worker without additional spend. It repeats authorization, booking, current attendance and the same usage reservation after winning the durable claim. If anything drifts or the opening window expires, it holds the claim without starting speech or retrying automatically. The provider interface remains injected: no hosted endpoint, credential provisioning, new room, invitation, capacity reservation or production provider call is introduced by this code. The source readers must be wired to independently authenticated protected records and actual room participation, and two real signed-in viewers must still verify audio and interaction. Fixture concurrency and failure tests are not hosted receipts.

The protected roster reader `readProtectedGalleryRoomReadiness` now accepts the existing LiveKit server SDK's read-only `listParticipants` interface. It compares two complete active-room readbacks (identity and provider SID) with freshly revalidated, isolated, authorized session/grant records; roles never come from participant metadata. A reconnect, unbound audience member, changed SID, missing moderator/guests or slow/faulted query holds readiness, as does insufficient existing reserved capacity. Only opaque session/account references leave the reader. The opening coordinator snapshots the original reservation reference before its asynchronous final check. This is still protected integration code: the actual scoped client, admission and capacity sources must be configured and independently verified before using it; no public API, grants, room creation or voice dispatch is present. See [LiveKit participant management](https://docs.livekit.io/intro/basics/rooms-participants-tracks/participants/) and [room-service API](https://docs.livekit.io/reference/other/roomservice-api/).

### Durable speech handoff (draft only)

The protected server speech adapter now reserves each exact cue once against the submitted dispatch receipt, its current phase and the approved UTF-8 output digest. The isolated draft PostgreSQL ledger serializes competing workers on the occurrence row; a reservation never returns an existing claim, and the one-time consumption RPC binds the same exact receipt, cue, claim, output digest and reviewed question binding before any synthesis. A changed question, duplicate, ended window, ambiguous write or previously consumed claim cannot be replayed. The two reviewed answers and no-question fallback are mutually constrained; the tally requires a sealed aggregate. No guest identity, speech contents or provider credentials are stored in the speech ledger. The adapter rechecks trusted authorization before both operations and returns no provider receipt to the worker. It still requires the actual authenticated worker bridge, source readers, exact speech hash verification by the worker, and independently verified protected capacity/attendee/moderator receipts. Consumption is permission for one attempt, not an audible guest receipt. No migration or endpoint is activated here.

### Authenticated speech bridge (draft only)

The server-only `handleGallerySpeechBridge` and separate Python `GallerySpeechBridgeClient` use a per-occurrence Preview secret to authenticate the exact POST bytes, deployment URL and ID, site commit, isolated database reference, room, worker version, approval a fresh random request nonce, and a short server-clock window. Responses are authenticated against the exact request signature. No client-provided approval, text or receipt can authorize a reservation: the handler re-resolves the approved draft booking, display and canonical voice, obtains current reviewed output/authorization through the protected reader, checks the durable dispatch receipt and rechecks the operator approval before the claim/consume RPC. Consumption is checked before the worker's existing approved speech boundary. Duplicates or ambiguity are held without retries or substitution; the client stops its speaking lane after a failed reservation or consumption. The Python/Node test verifies both directions of the protocol with a fixture key; database concurrency is independently exercised in disposable PostgreSQL. Local tests do not prove a signed-in audience, audible dialogue, or hosted moderation.

This is not a registered HTTP route, credential grant, service registration, or deployment. Before wiring the protected route, provision a distinct random 32-byte secret for the exact authorized occurrence using the isolated Preview and worker secret stores; never share it with a guest, reuse private-agent or production credentials, or weaken deployment protection. Pin the actual Preview environment and separately authorized database client and connect the trusted current moderator, admitted roster, capacity and approved speech readers. The existing authenticated opening/dispatch gate must independently authorize the worker before it joins or publishes audio. The protected worker must call the bridge using the exact HTTPS Preview endpoint with authorized infrastructure access; no public route, bypass, paid rendering or booking is introduced. Revoke the occurrence secret at close, and only proceed after real protected two-guest, moderator and failure receipts.

## Review the protected QA evidence

Use `reviewGalleryCloseLookRehearsal` to check normalized records from authorized staff and provider readbacks. Pin one rehearsal run, provider room, exact artwork, website commit and worker version. Use the exact approved voice ID from Gallery canon, not a display name or an attendee-supplied value. Keep attendee account/session references opaque; do not include logins, chat contents or tokens in PRs.

Require independent hosted records for two signed-in guests, the spoken response in the shared room, separately scoped moderation and private handoff, timed flow and failure/usage checks. Link the underlying protected evidence for reviewer inspection. A sample or fixture is not a hosted record; the checker does not authenticate source data, start sessions or publish an event.

Pin doors, show start, and close to the protected booking's exact UTC instants. Every receipt must carry all three instants from that booking. A time change invalidates the packet even if the same moderator grant still covers it. Require a scoped moderator grant starting no later than doors and expiring after close (expiry is exclusive), authenticated moderator presence at both boundaries, and a moderator session distinct from either guest. A grant alone is not evidence of attendance.

## Publish checklist

1. Bind the exact date, ending time, and the intended room and host to a single event record. Confirm the approved artwork’s public display asset, and do not reuse an unrelated lounge or Stage room. Validate any platform capacity rather than inventing it.
2. Confirm Zaria’s event interaction on the actual target build (not just her Gallery assignment) and a named, authorized room moderator with coverage from doors through close. Verify permitted guest access and cross-account replies on the protected path. Do not claim a live human host, add accounts or grants from this document, or enable an unverified voice path.
3. Use one canonical slug, `gallery-close-look-brass-meets-the-tide`, and the existing event listing path. Before publication, verify the join route and non-guest behavior separately. The free ticket price does not tell guests whether sign-in is required; include whatever the verified path actually requires.
4. Only once ready, publish the production booking once. Read back the public event page, all-events calendar, Gallery filter, and homepage. The [homepage](https://www.cafe-sativa.com/) uses the featured/next-event selection; set feature placement intentionally without changing unrelated events. Ensure the canonical share URL and correct venue-local and UTC dates match.
5. Keep a production receipt for the exact booking (public URL, date, join and access results, moderator confirmation). An approved date is not a chat receipt, and a Metricool item is not an event. Use the existing exact approval gate for any later promo.

The next Stage premiere remains a separate booking. It needs a cleared exact prerecorded cut, a working attendee playback route, and verified moderation before it gets a public date. Do not reopen or reuse the ended December 1 slot.


### Protected worker startup (draft implementation)

The authenticated coordinator bridge supports two separate startup operations. The
first checks the exact isolated provider dispatch, assigned room job, current
operator approval, canonical display and voice, independently authenticated
audience/moderator roster, and included capacity. Only one durable join claim is
issued for the occurrence. After the assigned worker connects without subscribing,
the second operation checks the same provider job and the worker's actual joined
participant SID, empty track list and publish-only permissions, plus a fresh
roster. Exactly one publish permit is consumed before creating the shared host
audio track. Worker retries, ambiguous responses, changed job assignments or
capacity, expired opening windows and revoked approvals fail closed.

These are permissions, not audible-playback receipts. No route, deployment,
worker registration, grant, booking, database migration or public switch is
authorized by this draft. Before a protected hosted rehearsal, wire the
isolated server readers and named non-production provider deployment, verify
actual SDK readback and the job/track callback, and collect distinct signed-in
guest and moderator receipts. No credentials from production, no
fallback provider, no additional spend.

### Confirmed track and per-cue authorization (draft)

After publish permission, the worker confirms the server-assigned track SID. The coordinator reads the exact provider job and participant twice around fresh authenticated roster and capacity evidence; the only permitted track is the single unmuted shared microphone track with the canonical name and the exact SID. A durable, one-time confirmation records only hashed SIDs. Each signed reserve and consume carries the same startup, job, participant and track proof; the server independently repeats provider, approval, booking, display, voice, roster and capacity checks. Atomic service-role wrappers combine the immutable track binding with the existing server-clock cue/question and exact speech claim. The old unbound speech RPCs are owner-only; the worker's own client holds after any ambiguous result and closes a failed attachment. The later cue path remains available after the opening permit expires only while the same confirmed track and current authorization persist. No second track or startup can be substituted.

This is isolated source and fixture coverage only, not an attendee playback or moderated-interaction receipt. Do not register a worker or public route, change recording, provision credentials, or book the session from this draft. The remaining hosted integration must use the authorized isolated deployment and separately verified signed-in guests and moderator.
