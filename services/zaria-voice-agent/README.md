# Private Zaria LiveKit pilot source
This is separate from the shared Café Sativa voice worker and does not change it,
the Stage, deployment manifests, or web routes. No LiveKit dispatch or production
flag is provided here. This worker intentionally cannot start unless its explicit
private-staging configuration is complete. Provider calls have not been run.

## No-send verification
Run `cd services/zaria-voice-agent; python3 -m unittest -v test_pilot` on
Python 3.12+ with standard library only. The fake bridge/socket tests exercise
auth rejection, no dial on invalid input, first-frame assembly, interruptions,
replacement-turn isolation and failure without fallback. They do not test SDK
imports, STT, a WebRTC call, real audio, provider speed or hosted configuration.

## Required private integration (not shipped)
1. Restrict the pilot website to authorized staff or invited participants, require
   opt-in microphone and sign-in; keep text-only Zaria available if voice fails.
   Use an approved isolated HTTPS preview hostname and separate WSS LiveKit project.
   Set the exact host allowlists and credentials below through secret storage.
   Never put credentials or grants in a client URL, console, test recording or logs.
2. Sign the worker grant in the staged app: host zaria, audience and environment
   for this exact bridge, authorized participant/account, assigned room,
   conversation, expiry and nonce. Verify signature, claims, expiry, room,
   ownership and withdrawal/disablement on every admit and turn request. Relay a
   grant only to the named dedicated worker. No web platform/bridge secret goes
   into the worker. The existing web-facing Stage/memory endpoint is not this API.
3. Wire private POST `/api/concierge/zaria/voice-v1/admit` and `/turn`; both
   require the scoped Bearer grant and JSON `{"version":"zaria-gallery-turn-v1",
   "room":"..."}`. Turn adds a final `utterance` (1–1,600 characters) and UUID
   `event_id`. Return JSON `version`, `audience="zaria-private-staging"`,
   `authorized=true`, `room`, `host="zaria"`, `voice_id` and `model_id` matching the
   immutable worker voice. Admit also returns `participant_identity` bound to the
   issued LiveKit token. Turn also returns `speech`, plain text (1–600 chars), from
   the same authorized Gallery answer/selection resolver as text. Deduplicate on
   scoped event_id and enforce a private pilot budget. Reuse the separate
   approved-link UI for navigation; no autopilot, purchase or staff action.
   A read-only memory snapshot is not enough: the shared resolver must run for
   each final utterance. Do not forward grants/links/profile data to synthesis.
4. Check dependencies and pinned SDK signatures with no accounts or private data.
   Configure the isolated projects and register `cafe-sativa-zaria` only after
   the bridge and owner-approved provider cost envelope are ready. Then, with
   synthetic test conversation and real test consent, verify exact Bree + v4
   supports the requested PCM dialogue, both desktop and mobile, microphone
   denial, exact timing and interruptions, six user/room/grant mismatch
   cases, zero fallback/other-host effects, text continuation on failure and no
   private listing or transcript disclosure. No promise of instant response:
   suggested acceptance p95 <2 s from end of speech to first audible word and
   <300 ms to stop at interruption; measure both. Review cold starts and vendor
   usage before enabling persistent service. Do not expose guests until separately
   approved. Use the Zaria flag to roll back without changing other hosts.

Private settings: `CS_ZARIA_WORKER_ENABLED=true`,
`CS_ZARIA_WORKER_ENV=private-staging`, `CS_ZARIA_BRIDGE_ORIGIN` (HTTPS origin only),
`CS_ZARIA_APPROVED_BRIDGE_HOST`, `CS_ZARIA_LIVEKIT_URL` (WSS origin only),
`CS_ZARIA_APPROVED_LIVEKIT_HOST`, `CS_ZARIA_LIVEKIT_KEY`,
`CS_ZARIA_LIVEKIT_SECRET`, `CS_ZARIA_ELEVENLABS_KEY`, `CS_ZARIA_DEEPGRAM_KEY`.
No fallback to shared environment variables. The bridge/SDK integration is not
tested; do not set these flags on production or reuse shared worker credentials.

Official API references:
- https://elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket
- https://docs.livekit.io/agents/multimodality/audio/#scripted-speech

## Hosted package gate (draft; not deployed)

Build context must be this worker directory, not the repository root. The image
runs as UID 10001 and includes only the worker and its dependencies. Build-time
package fetching is distinct from provider I/O; no secrets belong in the image.
CI checks the unconfigured container exits without a connection and the local
Silero model loads with networking disabled.

LiveKit Cloud automatically injects its own project's `LIVEKIT_URL`,
`LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`. For the dedicated QA project only,
opt in with `CS_ZARIA_LIVEKIT_CREDENTIALS=cloud-injected`, pin its exact WSS host
in `CS_ZARIA_APPROVED_LIVEKIT_HOST`, and omit all three explicit
`CS_ZARIA_LIVEKIT_{URL,KEY,SECRET}` variables. The exact HTTPS bridge host and
private-staging worker flags remain mandatory. Outside LiveKit Cloud the default
isolated-explicit mode still uses the three separately scoped explicit fields.

This does not supply an isolated bridge or hosted credentials and does not
authorize a deployment. Do not select a shared LiveKit project, disable shared
Vercel protection, add keys to CI, or upload a generated avatar. An isolated
host address, signed QA admission and owner-approved capped provider canary
remain separate gates. Keep detailed payload and transcript logging off.

## Separate shared Gallery audio candidate (not registered or deployed)

`shared_gallery_audio.py` is a protected event-only output adapter for the 15-minute close-looking program. It uses a single LiveKit room audio track, with no automatic input subscription, and the same exact Bree / eleven_v4 PCM transport. The opening job adapter requires current server authorization before connection and again before publishing the track; only current, durably claimed, time-bounded cues may invoke synthesis. A revoked, timed-out, interrupted or ambiguous cue clears queued audio and holds further speech. No automatic voice substitution, provider retries, private memory reuse or one-to-one agent changes. Local playout is not evidence that an attendee heard it. The deployment entrypoint and Dockerfile remain unchanged.

`test_shared_gallery_audio.py` checks clock, duplicate, scope, revocation and failure handling. `local_gallery_rtc_qa.py` uses ONLY disposable local WebRTC and synthetic PCM: two distinct subscriber identities must hear the same single track, with no duplicate cue. It does NOT prove actual authorization, real provider speech, signed-in viewer behavior or a hosted rehearsal. The future event worker needs the exact protected admission and durable cue-claim bridge, bounded signed grant, verified current room-scoped moderator, independent allowance and viewer receipts from #390 before protected activation. Do not deploy the historical worker stack or register this as a new hosted agent from this draft. Docs: https://docs.livekit.io/reference/python/livekit/rtc/audio_source/ and https://docs.livekit.io/agents/server/job/.

The worker accepts the exact prepared-speech packet returned by #394 (`claim` plus approved `speech`). `speak_prepared` verifies phase expiry, occurrence, UUID, UTF-8 SHA-256 and the identical UTF-16 length bound independently before asking its authenticated server bridge to consume the claim. Only a definitive boolean `true` allows the pinned provider transport to open. A replay on a new worker, ambiguous consumption, altered text, or invalid packet cannot invoke synthesis. The transport primitive remains for disposable synthetic PCM fixtures; no paid provider factory may bypass the prepared-speech entrypoint. This adds no deployed worker registration, credentials or HTTP route; the protected bridge still needs actual hosted integration.


### Gallery worker bridge integration (draft)

The shared Gallery transport and the exact occurrence-scoped coordinator client from #397 now live together on this isolated worker branch. Before connecting, validate the assigned job's `job.room.name` rather than the blank unconnected RTC `Room.name`; validate the actual connected room again before the publish-permit request. Once the server confirms the exact track, pin the local participant SID and publication SID and require the same connected room/track before and throughout any authorized speech. A replaced or reconnecting track clears and holds output; no alternate synthesis or redial. This preserves the existing private worker entrypoint and deployment manifests.

The disposable local WebRTC fixture uses three separately connected synthetic attendees, a genuinely unconnected worker RTC Room, real server room-service readbacks and the signed coordinator client/transport path with local authenticated response fixtures. Two listeners must receive non-silent fixture tone on the same confirmed track; a denied consume must never enter even the mocked synthesis factory. Also verify mismatched assigned/connected rooms and track drift. The fixture does not register a hosted job, authenticate real members, use a live speech provider, pay for synthesis or prove hosted moderation. The actual website coordinator, isolated credentials, assigned job, signed-in guests and accountable staff remain separate release prerequisites. No public deployment or booking.

The real local room-service test demonstrated that publication may be acknowledged before the track is visible in the provider roster. Wait at most three seconds (and never beyond the opening deadline) for the first subscription acknowledgment before the single track confirmation. A timeout or changed SID holds without another publish, confirmation, or synthesis attempt. The server still independently validates the exact roster and track; subscription is not playback evidence.

### Unattended protected cue runner

`gallery_event_runner.run_gallery_job` pairs the existing one-time attachment with the fixed 15-minute occurrence clock, authenticated one-shot `questions` action from #399, exact reserve/consume for every cue, and independent transport/monotonic deadline checks. Only an explicit completed decision permits the no-question fallback; no failed lookup, expired cue, replacement track, ambiguous response or late worker restart becomes speech. It awaits unpublish/room disconnect and requests SDK job shutdown without deleting the audience room. The run result is local playout only, never a guest receipt. The timer tests use an accelerated local clock and a fixture bridge, without invoking a voice provider. This is a callable isolated job body, not a registered/hosted worker, and does not alter the existing private agent or image startup. Pin both reviewed branches, the authorized infrastructure and room-scoped readers before a protected hosted run.
