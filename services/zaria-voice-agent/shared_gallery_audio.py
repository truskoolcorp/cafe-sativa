"""Draft shared-room transport for the isolated Gallery event lane.

This is not a worker registration, grant issuer, room creator or publication
authority. The protected coordinator owns admission and durable cue claims.
The existing private one-to-one agent and its deployment remain unchanged.
"""
import asyncio
from contextlib import aclosing
from dataclasses import dataclass
import re

from core import Unavailable
from dialogue import pcm_frames, SAMPLE_RATE, FRAME_BYTES

TRACK_NAME = "cafe-sativa-zaria-gallery-event"
ROOM_PREFIX = "cs-gallery-close-look-"
OCCURRENCE = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}", re.ASCII)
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

    @staticmethod
    def _opening(room, key, start_ms, now_ms):
        return (isinstance(key, str) and OCCURRENCE.fullmatch(key)
                and isinstance(start_ms, int) and not isinstance(start_ms, bool)
                and key.rsplit("-", 1)[1] == str(start_ms)
                and room.name == ROOM_PREFIX + key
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

    def _deadline(self, claim):
        if (self.closed or not isinstance(claim, SpeechClaim)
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

    async def speak_exact(self, claim, *, authorize, connect, key, speech):
        # Reuse the pinned Bree/eleven_v4 transport, not a second voice or
        # private-conversation path. The protected bridge supplies approved
        # speech; never pass private guest identity or unreviewed content.
        if not isinstance(speech, str) or not 1 <= len(speech.strip()) <= 600 or not key:
            return "held"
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
    if not SharedGalleryAudio._opening(ctx.room, occurrence_key, start_ms, now_ms):
        raise Unavailable("Shared Gallery job unavailable")
    async with asyncio.timeout(5):
        if await authorize_open(occurrence_key) is not True:
            raise Unavailable("Shared Gallery job denied")
    if not SharedGalleryAudio._opening(ctx.room, occurrence_key, start_ms, now_ms):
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
