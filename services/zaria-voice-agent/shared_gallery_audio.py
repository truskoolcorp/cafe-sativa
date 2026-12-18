"""Draft shared-room transport for the isolated Gallery event lane.

This is not a worker registration, grant issuer, room creator or publication
authority. The protected coordinator owns admission and durable cue claims.
The existing private one-to-one agent and its deployment remain unchanged.
"""
import asyncio
from contextlib import aclosing
from dataclasses import dataclass
import hashlib
import hmac
import re

from core import Unavailable
from dialogue import pcm_frames, SAMPLE_RATE, FRAME_BYTES

TRACK_NAME = "cafe-sativa-zaria-gallery-event"
ROOM_PREFIX = "cs-gallery-close-look-"
OCCURRENCE = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}", re.ASCII)
CLAIM_UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.ASCII)
SHA256 = re.compile(r"[0-9a-f]{64}", re.ASCII)
WINDOWS = {
    "first-look": (0, 120), "guided-look": (120, 360), "second-look": (360, 600),
    "tally": (600, 840), "question-1": (600, 840), "question-2": (600, 840),
    "question-fallback": (600, 840), "close": (840, 900),
}


@dataclass(frozen=True)
class SpeechClaim:
    # Produced only by the protected server after an atomic durable cue claim.
    occurrence_key: str
    cue: str
    claim_ref: str
    expires_at_ms: int
    speech_sha256: str = ""  # synthetic transport tests never invoke synthesis


def _matches_approved_speech(claim, speech):
    if (not isinstance(claim, SpeechClaim) or not isinstance(claim.speech_sha256, str)
            or not SHA256.fullmatch(claim.speech_sha256)
            or not isinstance(claim.claim_ref, str) or not CLAIM_UUID.fullmatch(claim.claim_ref)
            or not isinstance(speech, str) or speech.strip() != speech
            or not speech or any(ord(ch) < 32 or ord(ch) == 127 for ch in speech)):
        return False
    try:
        # The server counts JavaScript UTF-16 code units, not Python
        # codepoints. Reject malformed surrogate strings without dialing.
        if len(speech.encode("utf-16-le")) // 2 > 600:
            return False
        actual = hashlib.sha256(speech.encode("utf-8")).hexdigest()
    except UnicodeError:
        return False
    return hmac.compare_digest(actual, claim.speech_sha256)


def decode_prepared_speech(packet, occurrence_key, start_ms):
    """Validate the exact server response from the protected #394 adapter.

    This does not authenticate a packet. The worker must obtain it only
    through the separately authenticated, occurrence-scoped server bridge.
    A valid hash alone is not permission to speak.
    """
    if type(packet) is not dict or set(packet) != {"claim", "speech"}:
        return None
    wire = packet["claim"]
    if type(wire) is not dict or set(wire) != {
        "occurrenceKey", "cue", "claimRef", "speechSha256", "expiresAtMs"
    }:
        return None
    cue = wire["cue"]
    if (not isinstance(cue, str) or cue not in WINDOWS
            or wire["occurrenceKey"] != occurrence_key
            or not isinstance(occurrence_key, str) or not OCCURRENCE.fullmatch(occurrence_key)
            or type(start_ms) is not int or str(start_ms) != occurrence_key.rsplit("-", 1)[1]
            or type(wire["expiresAtMs"]) is not int
            or wire["expiresAtMs"] != start_ms + WINDOWS[cue][1] * 1000):
        return None
    claim = SpeechClaim(occurrence_key, cue, wire["claimRef"], wire["expiresAtMs"], wire["speechSha256"])
    return (claim, packet["speech"]) if _matches_approved_speech(claim, packet["speech"]) else None


class SharedGalleryAudio:
    """One local audio track, one bounded speaker, no inbound media handling.

    Both guests subscribe to the same track. Local playout is NOT a guest
    listening receipt. The room must already be independently authorized and
    connected with automatic subscription disabled.
    """
    def __init__(self, room, occurrence_key, start_ms, now_ms, *, source, publication):
        self.room = room
        self.occurrence_key, self.start_ms, self.now_ms = occurrence_key, start_ms, now_ms
        self.source, self.publication = source, publication
        self.closed = False
        self._active = False
        self._claims, self._cues = set(), set()
        self._confirmed = None
        self._opening_primes = 0

    @staticmethod
    def _opening(room, key, start_ms, now_ms):
        return SharedGalleryAudio._opening_name(room.name, key, start_ms, now_ms)

    @staticmethod
    def _opening_name(name, key, start_ms, now_ms):
        return (isinstance(key, str) and OCCURRENCE.fullmatch(key)
                and isinstance(start_ms, int) and not isinstance(start_ms, bool)
                and key.rsplit("-", 1)[1] == str(start_ms)
                and name == ROOM_PREFIX + key
                and start_ms <= now_ms() < start_ms + 120_000)

    @classmethod
    async def attach(cls, room, occurrence_key, start_ms, now_ms, *, authorize_open):
        # Caller must use an existing separately scoped room client with no
        # auto-subscription. This validates the precise occurrence again
        # before creating any track or using the speech provider.
        if not cls._opening(room, occurrence_key, start_ms, now_ms):
            raise Unavailable("Shared Gallery opening unavailable")
        async with asyncio.timeout(5):
            if await authorize_open(occurrence_key) is not True:
                raise Unavailable("Shared Gallery admission denied")
        if not cls._opening(room, occurrence_key, start_ms, now_ms):
            raise Unavailable("Shared Gallery opening expired")

        from livekit import rtc
        source = rtc.AudioSource(SAMPLE_RATE, 1, queue_size_ms=200)
        try:
            track = rtc.LocalAudioTrack.create_audio_track(TRACK_NAME, source)
            async with asyncio.timeout(5):
                publication = await room.local_participant.publish_track(
                    track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
            return cls(room, occurrence_key, start_ms, now_ms, source=source,
                       publication=publication)
        except BaseException:
            await source.aclose()
            raise

    def _transport_current(self):
        """Fail closed on reconnect/republication even during synthesis."""
        if self._confirmed is None or self.closed:
            return False
        try:
            from livekit import rtc
            local=self.room.local_participant
            publications=local.track_publications
            return (self.room.name == ROOM_PREFIX + self.occurrence_key
                    and self.room.connection_state == rtc.ConnectionState.CONN_CONNECTED
                    and (local.sid, self.publication.sid) == self._confirmed
                    and len(publications)==1
                    and publications.get(self._confirmed[1]) is self.publication
                    and self.publication.muted is False)
        except Exception:
            return False

    def bind_confirmed_transport(self, participant_sid, track_sid):
        """Called once after the independent server track-confirm response."""
        if self._confirmed is not None or not all(isinstance(v,str) and v for v in (participant_sid,track_sid)):
            return False
        self._confirmed = (participant_sid, track_sid)
        if not self._transport_current():
            self.abort()
            return False
        return True

    def _deadline(self, claim):
        if (self.closed or (self._confirmed is not None and not self._transport_current()) or not isinstance(claim, SpeechClaim)
                or claim.occurrence_key != self.occurrence_key
                or not isinstance(claim.cue, str) or claim.cue not in WINDOWS
                or not isinstance(claim.claim_ref, str)
                or not 1 <= len(claim.claim_ref) <= 256
                or claim.claim_ref.strip() != claim.claim_ref or
                isinstance(claim.expires_at_ms, bool) or not isinstance(claim.expires_at_ms, int)):
            return None
        start, stop = WINDOWS[claim.cue]
        now = self.now_ms()
        deadline = min(self.start_ms + stop * 1000, claim.expires_at_ms)
        return deadline if self.start_ms + start * 1000 <= now < deadline else None

    async def prime_opening(self):
        """Send only a short zero-PCM burst on the already sealed RTC track.

        No speech claim, external synthesis, recording, new track or provider
        session is involved. The browser can observe media clock progress
        before narration is permitted. Serialize with speech and stop at the
        original opening cutoff; an ambiguous transport failure holds.
        """
        def permitted():
            return (not self._cues and self._transport_current() and
                    self.start_ms <= self.now_ms() < self.start_ms+90000)
        if self._active or self._opening_primes>=20 or not permitted():
            return False
        self._active=True
        self._opening_primes+=1
        try:
            from livekit import rtc
            # Existing 24 kHz, mono, 20 ms PCM format. Never generate a tone.
            frame=rtc.AudioFrame(data=bytes(FRAME_BYTES),sample_rate=SAMPLE_RATE,
                                 num_channels=1,samples_per_channel=FRAME_BYTES//2)
            async with asyncio.timeout(1.5):
                for _ in range(30):
                    if not permitted():
                        self.abort()
                        return False
                    await self.source.capture_frame(frame)
                    await asyncio.sleep(.02)
                await self.source.wait_for_playout()
            if not permitted():
                self.abort()
                return False
            return True
        except asyncio.CancelledError:
            self.abort()
            raise
        except Exception:
            self.abort()
            return False
        finally:
            self._active=False

    async def play_claim(self, claim, *, authorize, frames):
        """Use a durable claim once. Authorize immediately before any TTS dial.

        frames is a factory for 24 kHz mono PCM; it is called only after this
        gate. A partial failure/timeout consumes the claim locally, stops
        further speech and requires explicit reconciliation (no second dial).
        """
        deadline = self._deadline(claim)
        if (deadline is None or self._active or claim.cue in self._cues
                or claim.claim_ref in self._claims):
            return "held"
        if ((claim.cue == "question-fallback" and self._cues.intersection(("question-1", "question-2"))) or
                (claim.cue in ("question-1", "question-2") and "question-fallback" in self._cues)):
            return "held"

        self._active = True
        self._claims.add(claim.claim_ref)
        self._cues.add(claim.cue)
        try:
            async with asyncio.timeout(min(5, max(.001, (deadline-self.now_ms())/1000))):
                if await authorize(claim) is not True:
                    self.abort()
                    return "held"
            deadline = self._deadline(claim)
            if deadline is None:
                self.abort()
                return "held"

            from livekit import rtc
            async with asyncio.timeout(min(40, max(.001, (deadline-self.now_ms())/1000))):
                seen = False
                async with aclosing(frames()) as stream:
                    async for pcm in stream:
                        if self._deadline(claim) is None:
                            raise Unavailable("Shared Gallery speech expired")
                        if not isinstance(pcm, bytes) or not 0 < len(pcm) <= FRAME_BYTES or len(pcm) % 2:
                            raise Unavailable("Invalid shared Gallery PCM")
                        frame = rtc.AudioFrame(data=pcm, sample_rate=SAMPLE_RATE,
                                               num_channels=1, samples_per_channel=len(pcm)//2)
                        await self.source.capture_frame(frame)
                        seen = True
                if not seen or self._deadline(claim) is None:
                    raise Unavailable("No complete shared Gallery speech")
                await self.source.wait_for_playout()
                if self._deadline(claim) is None:
                    raise Unavailable("Shared Gallery speech expired")

            return "local-playout"  # not an audience receipt
        except asyncio.CancelledError:
            self.abort()
            raise
        except Exception:
            self.abort()
            return "reconcile"
        finally:
            self._active = False

    async def speak_prepared(self, packet, *, consume, connect, key):
        """Only paid-synthesis entrypoint: exact wire contract, consume, then dial.

        consume(claim, speech) must call the authenticated protected server
        bridge, which revalidates and atomically consumes the matching digest
        and question binding. No truthy substitutes or recovery retry.
        The generic play_claim method is only the transport primitive and
        local synthetic test path; never give it an unguarded provider factory.
        """
        prepared = decode_prepared_speech(packet, self.occurrence_key, self.start_ms)
        if not self._transport_current():
            self.abort()
            return "held"
        if prepared is None or not key:
            return "held"
        claim, speech = prepared

        async def authorize(current):
            if current != claim or not _matches_approved_speech(current, speech):
                return False
            return await consume(current, speech) is True

        return await self.play_claim(claim, authorize=authorize,
                                     frames=lambda: pcm_frames(connect, key, speech))

    def abort(self):
        self.closed = True
        self.source.clear_queue()

    async def close(self):
        self.abort()
        try:
            async with asyncio.timeout(2):
                await self.room.local_participant.unpublish_track(self.publication.sid)
        finally:
            await self.source.aclose()


async def attach_authorized_job(ctx, occurrence_key, start_ms, now_ms, *, authorize_open):
    """Protected job-only adapter, not registered by the existing agent.

    Preflight the independent server approval before even connecting (no
    automatic subscription), then reauthorize in attach before publishing.
    The caller must implement the scoped admission reader and ensure once-only
    dispatch using the protected coordinator. Do not pass client metadata as
    authorization. No job is scheduled or worker registered by this module.
    """
    # JobContext.room is a new, unconnected RTC Room: its name and local
    # participant are not available yet. The assigned job carries the room;
    # the actual connected Room is independently checked by attach().
    # https://docs.livekit.io/agents/server/job/#connection-options
    assigned_room = getattr(getattr(ctx.job, "room", None), "name", None)
    if (not SharedGalleryAudio._opening_name(assigned_room, occurrence_key, start_ms, now_ms)
            or ctx.room.name not in ("", assigned_room)):
        raise Unavailable("Shared Gallery job unavailable")
    async with asyncio.timeout(5):
        if await authorize_open(occurrence_key) is not True:
            raise Unavailable("Shared Gallery job denied")
    if not SharedGalleryAudio._opening_name(assigned_room, occurrence_key, start_ms, now_ms):
        raise Unavailable("Shared Gallery job expired")
    from livekit.agents import AutoSubscribe
    try:
        async with asyncio.timeout(8):
            await ctx.connect(auto_subscribe=AutoSubscribe.SUBSCRIBE_NONE)
        return await SharedGalleryAudio.attach(ctx.room, occurrence_key, start_ms, now_ms,
                                               authorize_open=authorize_open)
    except BaseException:
        try:
            async with asyncio.timeout(2):
                await ctx.room.disconnect()
        except Exception:
            pass
        raise
