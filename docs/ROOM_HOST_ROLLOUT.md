# Lounge and Kitchen hosts

Don Aurelio Vanté (Cigar Lounge) and Andromeda Zouganelis (The Kitchen)
use the existing Ask text admission, request validation, host-scoped
history and verified event context. Their portraits come from the live
approved GLYPH registry and are served as display derivatives; no master
or secret is copied. Spoken replies require the exact matching approved
ElevenLabs voice. Events and venue promises remain grounded in confirmed
programming. No room, event, payment or membership access is granted by chat.

Real-time voice is off for these two hosts unless
`CS_ROOM_HOST_LIVEKIT_ENABLED=true`. This does not change the existing
hosts or Zaria's dedicated worker. Enable it only after the existing
shared `services/voice-agent` worker accepts both new hosts. Keep the
existing provider account, credentials and admission settings; record its
current deployment for rollback. Verify before public enablement in the
appropriate authenticated test environment:

1. Both canonical portraits actually load, text routes are separate, and
   a guest can open each room's text conversation.
2. For each host, verify the approved voice and two spoken turns in one
   authenticated LiveKit session with persistent same-host history.
3. Verify the older shared hosts still work and Zaria's dedicated worker
   is unchanged. Verify Lounge event membership guards, the Premiere
   landing copy, and all scheduled admission limits remain intact.

This does not create an ElevenLabs agent, a LiveKit project or a paid
resource. It does not enable avatar video. Preserve the venue's current
active-show protection; do not treat room-specific programming as an
authorized change to Stage.
