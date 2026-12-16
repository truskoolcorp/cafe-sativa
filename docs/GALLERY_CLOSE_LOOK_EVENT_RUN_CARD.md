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
