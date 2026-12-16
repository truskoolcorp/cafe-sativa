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
STARTUP = "339fc640-80d0-472a-9d92-ea2d1bcd8f99"
PROOF = {"jobId":"assigned","startupRef":STARTUP,"participantSid":"joined-sid","trackSid":"track-one"}


class Audio:
    occurrence_key = KEY
    def __init__(self):
        self.closed = False
        self.calls = 0
        self.consumes = 0
        self.publication = SimpleNamespace(sid="track-one",wait_for_subscription=AsyncMock())

    def abort(self):
        self.closed = True

    def bind_confirmed_transport(self,participant_sid,track_sid):
        return participant_sid == "joined-sid" and track_sid == self.publication.sid

    async def close(self):
        self.closed=True

    async def speak_prepared(self, packet, *, consume, connect, key):
        self.calls += 1
        assert packet == PACKET
        if await consume(CLAIM,packet["speech"]):
            self.consumes += 1
            return "local-playout"
        return "held"


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def attach_fixture(self, client, audio, confirmation=None):
        client._request=AsyncMock(side_effect=[{"startupRef":STARTUP},{"publish":True},
            {"confirmed":True} if confirmation is None else confirmation])
        ctx=SimpleNamespace(job=SimpleNamespace(id="assigned"),room=SimpleNamespace(
            local_participant=SimpleNamespace(sid=""),disconnect=AsyncMock()))
        async def attach(ctx, occurrence_key, start_ms, now_ms, *, authorize_open):
            self.assertTrue(await authorize_open(occurrence_key))
            ctx.room.local_participant.sid="joined-sid"
            self.assertTrue(await authorize_open(occurrence_key))
            return audio
        with patch.dict(sys.modules,{"shared_gallery_audio":SimpleNamespace(attach_authorized_job=attach)}):
            result=await client.attach_job(ctx,START,lambda:START)
        return result,ctx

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
        audio = Audio()
        result,_=await self.attach_fixture(client,audio)
        self.assertIs(result,audio)
        self.assertEqual(client._request.await_args_list[0].args[0],{"action":"join","jobId":"assigned"})
        self.assertEqual(client._request.await_args_list[1].args[0],{"action":"publish","jobId":"assigned","startupRef":STARTUP,"participantSid":"joined-sid"})
        self.assertEqual(client._request.await_args_list[2].args[0],{"action":"confirm","worker":PROOF})

    async def test_missing_or_denied_track_seal_cannot_reserve_or_speak(self):
        client,audio=GallerySpeechBridgeClient(CONFIG),Audio()
        client._request=AsyncMock()
        self.assertIsNone(await client.reserve("first-look"))
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
        self.assertEqual(client._request.await_count,0)
        result,ctx=await self.attach_fixture(client,audio,{"confirmed":False})
        self.assertIsNone(result)
        self.assertTrue(audio.closed)
        ctx.room.disconnect.assert_awaited_once()
        self.assertIsNone(await client.reserve("first-look"))
        self.assertEqual(client._request.await_count,3)

    async def test_subscription_timeout_or_republication_never_confirms(self):
        for failure in ("timeout","replacement"):
            client,audio=GallerySpeechBridgeClient(CONFIG),Audio()
            async def wait():
                if failure=="timeout": raise TimeoutError("fixture")
                audio.publication.sid="replaced"
            audio.publication.wait_for_subscription.side_effect=wait
            result,ctx=await self.attach_fixture(client,audio)
            self.assertIsNone(result)
            self.assertEqual(client._request.await_count,2)
            self.assertTrue(audio.closed)
            ctx.room.disconnect.assert_awaited_once()

    async def test_reserve_then_consumes_exact_claim_before_synthesis_boundary(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        await self.attach_fixture(client,audio)
        client._request = AsyncMock(side_effect=[PACKET,{"consumed":True}])
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"local-playout")
        self.assertEqual(audio.consumes,1)
        self.assertEqual(client._request.await_count,2)
        self.assertEqual(client._request.await_args_list[0].args[0],{"action":"reserve","cue":"first-look","worker":PROOF})
        self.assertEqual(client._request.await_args_list[1].args[0]["claim"]["claimRef"],CLAIM.claim_ref)
        self.assertEqual(client._request.await_args_list[1].args[0]["worker"],PROOF)
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
        self.assertFalse(await client.consume(CLAIM,PACKET["speech"]))
        self.assertEqual(client._request.await_count,2)

    async def test_question_plan_is_exact_and_one_shot(self):
        for value, expected in [({"cues":["tally","question-1","question-2"]},("tally","question-1","question-2")),
                                ({"cues":["question-fallback"]},("question-fallback",)),
                                (None,None),({"cues":[]},None),({"cues":["question-2"]},None),
                                ({"cues":["question-1","question-fallback"]},None)]:
            client,audio=GallerySpeechBridgeClient(CONFIG),Audio()
            await self.attach_fixture(client,audio)
            client._request=AsyncMock(return_value=value)
            self.assertEqual(await client.question_plan(),expected)
            self.assertIsNone(await client.question_plan())
            client._request.assert_awaited_once_with({"action":"questions","worker":PROOF})

    async def test_ambiguous_reserve_stops_without_consume_or_retry(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        await self.attach_fixture(client,audio)
        client._request = AsyncMock(return_value=None)
        self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
        self.assertTrue(audio.closed)
        self.assertEqual(audio.calls,0)
        self.assertEqual(await client.speak_cue(audio,"guided-look",connect=None,key="fixture"),"held")
        self.assertEqual(client._request.await_count,1)

    async def test_non_boolean_or_ambiguous_consume_stops_speaking_lane(self):
        for bad in (None,{"consumed":"true"},{"consumed":True,"extra":True}):
            client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
            await self.attach_fixture(client,audio)
            client._request = AsyncMock(side_effect=[PACKET,bad])
            self.assertEqual(await client.speak_cue(audio,"first-look",connect=None,key="fixture"),"held")
            self.assertTrue(audio.closed)
            self.assertEqual(audio.consumes,0)
            self.assertEqual(client._request.await_count,2)

    async def test_competing_cues_and_cancellation_do_not_restart_lane(self):
        client, audio = GallerySpeechBridgeClient(CONFIG), Audio()
        await self.attach_fixture(client,audio)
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
