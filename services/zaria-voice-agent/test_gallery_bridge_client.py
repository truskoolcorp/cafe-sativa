import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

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
