"""Isolated Gallery speech coordinator client; no worker is registered here.

Use a distinct per-occurrence secret delivered by the protected operator.
Never use the private voice grant, production secrets or protection bypasses.
An uncertain reserve/consume is held, not retried.
"""
from dataclasses import dataclass, field
import asyncio
import hashlib
import hmac
import json
import re
import secrets
import time

PATH = "/api/internal/gallery/voice-speech"
MAX_BODY = 8192
HEX = re.compile(r"[0-9a-f]{64}")
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
REF = re.compile(r"[\x21-\x7e]{1,256}")
CUES = {"first-look", "guided-look", "second-look", "tally", "question-1", "question-2", "question-fallback", "close"}
GALLERY_QA_AGENT_NAME = "cafe-sativa-zaria-gallery-qa"


def is_gallery_qa_worker_target(agent, deployment):
    return (agent == GALLERY_QA_AGENT_NAME and isinstance(deployment, str)
            and deployment != "production"
            and bool(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,20}[a-z0-9])?", deployment)))


@dataclass(frozen=True)
class BridgeConfig:
    origin: str
    deployment_id: str
    site_commit: str
    database_ref: str
    occurrence_key: str
    room_id: str
    worker_version: str
    approval_ref: str
    key_hex: str = field(repr=False)

    def __post_init__(self):
        if not (re.fullmatch(r"https://[a-z0-9-]+\.vercel\.app", self.origin)
                and re.fullmatch(r"[0-9a-f]{40}", self.site_commit)
                and re.fullmatch(r"[a-z0-9]{20}", self.database_ref)
                and self.database_ref != "nwfxvhqbjtfvoopcadff"
                and re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[1-9][0-9]{0,15}", self.occurrence_key)
                and self.room_id == "cs-gallery-close-look-" + self.occurrence_key
                and all(re.fullmatch(r"[\x21-\x7e]{1,256}", v) for v in
                        (self.deployment_id, self.worker_version, self.approval_ref))
                and HEX.fullmatch(self.key_hex)):
            raise ValueError("Invalid isolated Gallery bridge scope")

    @property
    def url(self):
        return self.origin + PATH


def _digest(body):
    return hashlib.sha256(body).hexdigest()


def _mac(c, material):
    return hmac.new(bytes.fromhex(c.key_hex), material.encode("ascii"), hashlib.sha256).hexdigest()


def sign_request(c, payload, now_ms):
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(body) > MAX_BODY or type(now_ms) is not int or not 10**12 <= now_ms < 10**13:
        raise ValueError("Invalid Gallery bridge request")
    timestamp = str(now_ms)
    nonce = secrets.token_hex(16)
    signature = _mac(c, "\n".join(("cs-gallery-speech-v1", "POST", c.url, c.deployment_id,
        c.site_commit, c.database_ref, c.occurrence_key, c.room_id, c.worker_version, c.approval_ref,
        timestamp, nonce, _digest(body))))
    return body, {"Content-Type": "application/json", "x-cs-gallery-time": timestamp,
                  "x-cs-gallery-nonce": nonce, "x-cs-gallery-signature": signature}


def verify_response(c, request_signature, body, response_signature):
    if (not isinstance(body, bytes) or not 0 < len(body) <= MAX_BODY
            or not isinstance(response_signature, str) or not HEX.fullmatch(response_signature)
            or not isinstance(request_signature, str) or not HEX.fullmatch(request_signature)):
        return None
    expected = _mac(c, "\n".join(("cs-gallery-speech-response-v1", request_signature, _digest(body))))
    if not hmac.compare_digest(expected, response_signature):
        return None
    try:
        return json.loads(body.decode("utf-8"))
    except (ValueError, UnicodeError):
        return None


class GallerySpeechBridgeClient:
    def __init__(self, config):
        self._config = config
        self._attempted = set()
        self._consume_attempted = set()
        self._held = False
        self._active = False
        self._join_attempted = False
        self._publish_attempted = False
        self._startup_ref = None
        self._job_id = None
        self._publish_permitted = False
        self._participant_sid = None
        self._confirm_attempted = False
        self._worker_proof = None
        self._attached = None
        self._question_plan_attempted = False
        self._probe_attempted = False

    async def probe(self, agent_name, agent_deployment):
        """Single signed read-only reachability challenge; never a join permit."""
        if self._held or self._probe_attempted or not is_gallery_qa_worker_target(agent_name, agent_deployment):
            return False
        self._probe_attempted = True
        result = await self._request({"action": "probe", "agentName": agent_name, "agentDeployment": agent_deployment})
        return type(result) is dict and set(result) == {"reachable"} and result["reachable"] is True

    async def _request(self, payload):
        # Dedicated bounded session, no redirects, ambient proxy, cookies,
        # disabled TLS verification, fallback URL or retry. POST is not an
        # idempotent transport request even though the ledger prevents repeats.
        import aiohttp
        try:
            now = int(time.time() * 1000)
            c = self._config
            body, headers = sign_request(c, payload, now)
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=4),
                    trust_env=False, cookie_jar=aiohttp.DummyCookieJar(), auto_decompress=False) as session:
                async with session.post(c.url, data=body, headers=headers, allow_redirects=False) as resp:
                    if resp.status != 200 or resp.headers.get("Content-Type") != "application/json":
                        return None
                    chunks = bytearray()
                    async for chunk in resp.content.iter_chunked(4096):
                        chunks.extend(chunk)
                        if len(chunks) > MAX_BODY:
                            return None
                    if abs(int(time.time() * 1000) - now) > 15_000:
                        return None
                    return verify_response(c, headers["x-cs-gallery-signature"], bytes(chunks),
                                           resp.headers.get("x-cs-gallery-response"))
        except (aiohttp.ClientError, TimeoutError, ValueError, UnicodeError):
            return None

    async def authorize_job_join(self, job_id):
        """Single-use permit immediately before the assigned job connects."""
        if (self._held or self._join_attempted or not isinstance(job_id, str)
                or not REF.fullmatch(job_id)):
            return False
        self._join_attempted = True
        try:
            result = await self._request({"action":"join","jobId":job_id})
            if (type(result) is not dict or set(result) != {"startupRef"}
                    or not isinstance(result["startupRef"], str) or not UUID.fullmatch(result["startupRef"])):
                self._held = True
                return False
            self._job_id, self._startup_ref = job_id, result["startupRef"]
            return True
        except BaseException:
            self._held = True
            raise

    async def authorize_job_publish(self, job_id, participant_sid):
        """Single-use permit after the assigned participant joins, before publishing."""
        if (self._held or self._publish_attempted or not self._startup_ref or job_id != self._job_id
                or not isinstance(participant_sid, str) or not REF.fullmatch(participant_sid)):
            return False
        self._publish_attempted = True
        try:
            result = await self._request({"action":"publish","jobId":job_id,"startupRef":self._startup_ref,
                                          "participantSid":participant_sid})
            accepted = type(result) is dict and set(result) == {"publish"} and result["publish"] is True
            if not accepted:
                self._held = True
            self._publish_permitted = accepted
            if accepted:
                self._participant_sid = participant_sid
            return accepted
        except BaseException:
            self._held = True
            raise

    async def _confirm_track(self, track_sid):
        if (self._held or self._confirm_attempted or not self._publish_permitted
                or not isinstance(track_sid,str) or not REF.fullmatch(track_sid)):
            return False
        self._confirm_attempted = True
        proof = {"jobId":self._job_id,"startupRef":self._startup_ref,
                 "participantSid":self._participant_sid,"trackSid":track_sid}
        try:
            result = await self._request({"action":"confirm","worker":proof})
            if type(result) is not dict or set(result) != {"confirmed"} or result["confirmed"] is not True:
                self._held = True
                return False
            self._worker_proof = proof
            return True
        except BaseException:
            self._held = True
            raise

    async def attach_job(self, ctx, start_ms, now_ms):
        """Bind the existing two-gate job adapter, without registering a worker.

        Job ID and post-connect SID come from the assigned SDK context. The
        coordinator independently verifies both against provider readback.
        """
        from shared_gallery_audio import attach_authorized_job
        if self._held or self._join_attempted:
            return None
        job_id = ctx.job.id

        async def authorize_open(occurrence_key):
            if occurrence_key != self._config.occurrence_key:
                return False
            if not self._join_attempted:
                return await self.authorize_job_join(job_id)
            return await self.authorize_job_publish(job_id,ctx.room.local_participant.sid)

        attached = None
        async def close_failed_attachment():
            if attached is not None:
                attached.abort()
                try:
                    await attached.close()
                finally:
                    async with asyncio.timeout(2):
                        await ctx.room.disconnect()

        try:
            attached = await attach_authorized_job(ctx,self._config.occurrence_key,start_ms,now_ms,
                                                  authorize_open=authorize_open)
            # RTC publish can return before the provider's room-service read
            # sees the track. Wait once for a real subscriber acknowledgment,
            # not a second publish or confirmation attempt. This is not an
            # audible-playback receipt; the server must still verify the track.
            # https://docs.livekit.io/reference/python/livekit/rtc/track_publication/
            initial_sid=attached.publication.sid
            remaining=(start_ms+120_000-now_ms())/1000
            if remaining<=0:
                self._held=True
                await close_failed_attachment()
                return None
            try:
                async with asyncio.timeout(min(3,remaining)):
                    await attached.publication.wait_for_subscription()
            except TimeoutError:
                self._held=True
                await close_failed_attachment()
                return None
            if (not self._publish_permitted or attached.publication.sid!=initial_sid or
                    now_ms()>=start_ms+120_000 or not await self._confirm_track(initial_sid)
                    or not attached.bind_confirmed_transport(self._participant_sid,self._worker_proof["trackSid"])):
                self._held = True
                await close_failed_attachment()
                return None
            self._attached = attached
            return attached
        except BaseException:
            self._held = True
            if attached is not None:
                try:
                    if not attached.closed:
                        await close_failed_attachment()
                except Exception:
                    pass
            raise

    async def reserve(self, cue):
        if self._held or self._worker_proof is None or not isinstance(cue, str) or cue not in CUES or cue in self._attempted:
            return None
        self._attempted.add(cue)
        try:
            result = await self._request({"action":"reserve","cue":cue,"worker":dict(self._worker_proof)})
        except BaseException:
            self._held = True
            raise
        if (type(result) is not dict or set(result) != {"claim", "speech"}
                or type(result["claim"]) is not dict or result["claim"].get("cue") != cue
                or result["claim"].get("occurrenceKey") != self._config.occurrence_key):
            self._held = True
            return None
        # SharedGalleryAudio.speak_prepared performs the independent exact
        # claim, phase and approved-text hash validation before consumption.
        return result

    async def question_plan(self):
        """Read one exact authenticated plan. Empty/denied is never fallback."""
        if self._held or self._active or self._question_plan_attempted or self._worker_proof is None or self._attached is None or not self._attached._transport_current():
            return None
        self._question_plan_attempted = True
        self._active = True
        try:
            result = await self._request({"action":"questions","worker":dict(self._worker_proof)})
            if type(result) is dict and set(result)=={"cues"} and type(result["cues"]) is list:
                cues=tuple(result["cues"])
                allowed=(("question-fallback",),("question-1",),("question-1","question-2"))
                if cues in allowed or any(cues==("tally",)+option for option in allowed):
                    return cues
            self._held=True
            return None
        except BaseException:
            self._held=True
            raise
        finally:
            self._active=False

    async def consume(self, claim, speech):
        if (self._held or self._worker_proof is None or claim.occurrence_key != self._config.occurrence_key
                or claim.cue not in self._attempted or claim.cue in self._consume_attempted):
            return False
        self._consume_attempted.add(claim.cue)
        try:
            result = await self._request({"action":"consume", "claim":{
                "occurrenceKey": claim.occurrence_key, "cue": claim.cue, "claimRef": claim.claim_ref,
                "speechSha256": claim.speech_sha256, "expiresAtMs": claim.expires_at_ms}, "speech":speech,"worker":dict(self._worker_proof)})
        except BaseException:
            self._held = True
            raise
        accepted = type(result) is dict and set(result) == {"consumed"} and result["consumed"] is True
        if not accepted:
            self._held = True
        return accepted

    async def speak_cue(self, audio, cue, *, connect, key):
        """Pair the real #393 speaking boundary directly with this client.

        Only for an independently admitted SharedGalleryAudio instance. An
        ambiguous reserve or failed consume ends the local speaking lane.
        The worker registration and protected opening gate are separate.
        """
        if (self._held or self._active or audio is not self._attached or self._worker_proof is None or audio.occurrence_key != self._config.occurrence_key
                or audio.closed or not isinstance(cue,str) or cue not in CUES):
            return "held"
        if cue in self._attempted:
            return "held"
        self._active = True
        try:
            if not audio._transport_current() or (cue == "first-look" and not await self._wait_opening_audio(audio)):
                self._held = True
                audio.abort()
                return "held"
            packet = await self.reserve(cue)
            if packet is None:
                audio.abort()
                return "held"
            result = await audio.speak_prepared(packet, consume=self.consume, connect=connect, key=key)
            if result != "local-playout":
                self._held = True
                audio.abort()
            return result
        except BaseException:
            self._held = True
            audio.abort()
            raise
        finally:
            self._active = False

    async def _wait_opening_audio(self, audio):
        # Only a definitive authenticated false permits another read. Never
        # retry a reserve/consume or start speech on a missing response. Leave
        # at least 30 seconds of the original first-look window for narration.
        try:
            async with asyncio.timeout(60):
                for _ in range(20):
                    if not audio._transport_current() or not audio.start_ms <= audio.now_ms() < audio.start_ms+90000:
                        return False
                    # Occupy only the already authorized track with zero PCM.
                    # This avoids a circular dependency between media-clock
                    # progress and the first paid synthesis permit.
                    if not await audio.prime_opening():
                        return False
                    result = await self._request({"action":"opening-ready","worker":dict(self._worker_proof)})
                    if type(result) is not dict or set(result) != {"ready"} or type(result["ready"]) is not bool:
                        return False
                    if result["ready"]:
                        return audio._transport_current() and audio.start_ms <= audio.now_ms() < audio.start_ms+90000
                    await asyncio.sleep(2)
        except TimeoutError:
            return False
        return False
