"""Isolated Gallery speech coordinator client; no worker is registered here.

Use a distinct per-occurrence secret delivered by the protected operator.
Never use the private voice grant, production secrets or protection bypasses.
An uncertain reserve/consume is held, not retried.
"""
from dataclasses import dataclass, field
import hashlib
import hmac
import json
import re
import secrets
import time

PATH = "/api/internal/gallery/voice-speech"
MAX_BODY = 8192
HEX = re.compile(r"[0-9a-f]{64}")
CUES = {"first-look", "guided-look", "second-look", "tally", "question-1", "question-2", "question-fallback", "close"}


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

    async def reserve(self, cue):
        if self._held or not isinstance(cue, str) or cue not in CUES or cue in self._attempted:
            return None
        self._attempted.add(cue)
        result = await self._request({"action":"reserve","cue":cue})
        if (type(result) is not dict or set(result) != {"claim", "speech"}
                or type(result["claim"]) is not dict or result["claim"].get("cue") != cue
                or result["claim"].get("occurrenceKey") != self._config.occurrence_key):
            self._held = True
            return None
        # SharedGalleryAudio.speak_prepared performs the independent exact
        # claim, phase and approved-text hash validation before consumption.
        return result

    async def consume(self, claim, speech):
        if (self._held or claim.occurrence_key != self._config.occurrence_key
                or claim.cue not in self._attempted or claim.cue in self._consume_attempted):
            return False
        self._consume_attempted.add(claim.cue)
        result = await self._request({"action":"consume", "claim":{
            "occurrenceKey": claim.occurrence_key, "cue": claim.cue, "claimRef": claim.claim_ref,
            "speechSha256": claim.speech_sha256, "expiresAtMs": claim.expires_at_ms}, "speech":speech})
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
        if (self._held or self._active or audio.occurrence_key != self._config.occurrence_key
                or audio.closed or not isinstance(cue,str) or cue not in CUES):
            return "held"
        if cue in self._attempted:
            return "held"
        self._active = True
        try:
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
