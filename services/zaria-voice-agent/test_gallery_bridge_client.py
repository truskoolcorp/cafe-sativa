import asyncio
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from gallery_bridge_client import BridgeConfig, GallerySpeechBridgeClient

START = 1797706800000
KEY = "339fc640-80d0-472a-9d92-ea2d1bcd8f99-" + str(START)
CONFIG = BridgeConfig("https://gallery-fixture.vercel.app", "fixture-deployment", "a"*40,
    "abcdefghijklmnopqrst", KEY, "cs-gallery-close-look-"+KEY, "fixture-worker", "fixture-approval", "ab"*32)
CLAIM = SimpleNamespace(occurrence_key=KEY,cue="first-look",claim_ref="claim-fixture",speech_sha256="d"*64,expires_at_ms=START+120000)
PACKET = {"claim":{"occurrenceKey":KEY,"cue":"first-look"},"speech":"Fixture only"}


class Audio:
    occurrence_key = KEY
    def __init__(self):
        self.closed = False
        self.calls = 0
        self.consumes = 0

    def abort(self):
        self.closed = True

    async def speak_prepared(self, packet, *, consume, connect, key):
        self.calls += 1
        assert packet == PACKET
        if await consume(CLAIM,packet["speech"]):
            self.consumes += 1
            return "local-playout"
        return "held"


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def test_job_join_and_publish_each_require_a_single_exact_response(self):
        client = GallerySpeechBridgeClient(CONFIG)
        ref = "339fc640-80d0-472a-9d92-ea2d1bcd8f99"
        client._request = AsyncMock(side_effect=[{"startupRef":ref},{"publish":True}])
        self.assertFalse(await client.authorize_job_publish("job-one","sid-one"))
        self.assertTrue(await client.authorize_job_join("job-one"))
        self.assertFalse(await client.authorize_job_join("job-one"))
        self.assertFalse(await client.authorize_job_publish("job-two","sid-one"))
        self.assertTrue(await client.authorize_job_publish("job-one","sid-one"))
        self.assertFalse(await client.authorize_job_publish("job-one","sid-one"))
        self.assertEqual(client._request.await_count,2)
        self.assertEqual(client._request.await_args_list[1].args[0],{"action":"publish","jobId":"job-one","startupRef":ref,"participantSid":"sid-one"})

    async def test_startup_uncertainty_never_retries(self):
        client = GallerySpeechBridgeClient(CONFIG)
        client._request = AsyncMock(return_value=None)
        self.assertFalse(await client.authorize_job_join("job-one"))
        self.assertFalse(await client.authorize_job_join("job-one"))
        self.assertFalse(await client.authorize_job_publish("job-one","sid-one"))
        self.assertEqual(client._request.await_count,1)

    async def test_attachment_uses_assigned_job_and_post_connect_sid(self):
        client = GallerySpeechBridgeClient(CONFIG)
        ref = "339fc640-80d0-472a-9d92-ea2d1bcd8f99"
        client._request = AsyncMock(side_effect=[{"startupRef":ref},{"publish":True}])
        ctx = SimpleNamespace(job=SimpleNamespace(id="assigned"),room=SimpleNamespace(local_participant=SimpleNamespace(sid="")))
        audio = Audio()

        async def attach(ctx, occurrence_key, start_ms, now_ms, *, authorize_open):
            self.assertTrue(await authorize_open(occurrence_key))
            ctx.room.local_participant.sid="joined-sid"
            self.assertTrue(await authorize_open(occurrence_key))
            return audio

        with patch.dict(sys.modules,{"shared_gallery_audio":SimpleNamespace(attach_authorized_job=attach)}):
            self.assertIs(await client.attach_job(ctx,START,lambda:START),audio)
        self.assertEqual(client._request.await_args_list[0].args[0],{"action":"join","jobId":"assigned"})
        self.assertEqual(client._request.await_args_list[1].args[0],{"action":"publish","jobId":"assigned","startupRef":ref,"participantSid":"joined-sid"})

    async def test_reserve_then_consumes_exact_claim_before_synthesis_boundary(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        client._request = AsyncMock(side_effect=[PACKET,{"consumed":True}])
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"local-playout")
        self.assertEqual(audio.consumes,1)
        self.assertEqual(client._request.await_count,2)
        self.assertEqual(client._request.await_args_list[0].args[0],{"action":"reserve","cue":"first-look"})
        self.assertEqual(client._request.await_args_list[1].args[0]["claim"]["claimRef"],CLAIM.claim_ref)
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
        self.assertFalse(await client.consume(CLAIM,PACKET["speech"]))
        self.assertEqual(client._request.await_count,2)

    async def test_ambiguous_reserve_stops_without_consume_or_retry(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        client._request = AsyncMock(return_value=None)
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
        self.assertTrue(audio.closed)
        self.assertEqual(audio.calls,0)
        self.assertEqual(await client.speak_cue(audio,"guided-look",connect=None,key="fixture"),"held")
        self.assertEqual(client._request.await_count,1)

    async def test_non_boolean_or_ambiguous_consume_stops_speaking_lane(self):
        for bad in (None,{"consumed":"true"},{"consumed":True,"extra":True}):
            client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
            client._request = AsyncMock(side_effect=[PACKET,bad])
            self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
            self.assertTrue(audio.closed)
            self.assertEqual(audio.consumes,0)
            self.assertEqual(client._request.await_count,2)

    async def test_competing_cues_and_cancellation_do_not_restart_lane(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        entered=asyncio.Event()
        async def pending(_):
            entered.set()
            await asyncio.Future()
        client._request=AsyncMock(side_effect=pending)
        task=asyncio.create_task(client.speak_cue(audio,"first-look",connect=None,key="fixture"))
        await entered.wait()
        self.assertEqual(await client.speak_cue(audio,"guided-look",connect=None,key="fixture"),"held")
        task.cancel()
        with self.assertRaises(asyncio.CancelledError): await task
        self.assertTrue(audio.closed)
        self.assertEqual(client._request.await_count,1)


if __name__ == "__main__":
    unittest.main()
