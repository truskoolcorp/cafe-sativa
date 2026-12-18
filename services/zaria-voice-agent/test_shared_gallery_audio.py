"""Provider-free regression of shared cue safety; real RTC in separate fixture."""
import asyncio
import hashlib
import unittest
from unittest.mock import patch, AsyncMock
from types import SimpleNamespace
from livekit import rtc
from shared_gallery_audio import SharedGalleryAudio, SpeechClaim, ROOM_PREFIX, decode_prepared_speech, attach_authorized_job
from core import Unavailable

START=1797706800000
KEY="339fc640-80d0-472a-9d92-ea2d1bcd8f99-"+str(START)

class FakeSource:
    def __init__(self):
        self.frames=[]
        self.clear_count=0
        self.closed=False
    async def capture_frame(self, frame):
        self.frames.append(frame)
    async def wait_for_playout(self): pass
    def clear_queue(self): self.clear_count+=1
    async def aclose(self): self.closed=True

class TestSharedAudio(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.clock=START
        self.s=FakeSource()
        async def unpublish(sid): self.unpublished=sid
        pub=SimpleNamespace(sid="fixture-pub",muted=False)
        room=SimpleNamespace(name=ROOM_PREFIX+KEY,connection_state=rtc.ConnectionState.CONN_CONNECTED,
                             local_participant=SimpleNamespace(unpublish_track=unpublish,sid="fixture-participant",
                                                               track_publications={pub.sid:pub}))
        self.output=SharedGalleryAudio(room, KEY, START, lambda: self.clock, source=self.s,
                                      publication=pub)
        self.dials=0
        self.assertTrue(self.output.bind_confirmed_transport("fixture-participant","fixture-pub"))
    async def frames(self):
        self.dials+=1
        yield bytes(960)
        yield bytes(960)
    async def yes(self, claim): return True
    async def no(self, claim): return False
    def claim(self, cue="first-look", ref="one", expiry=START+120000, key=KEY):
        return SpeechClaim(key, cue, ref, expiry)
    async def test_same_cue_cannot_play_twice(self):
        self.assertEqual(await self.output.play_claim(self.claim(),authorize=self.yes,frames=self.frames),"local-playout")
        self.assertEqual(await self.output.play_claim(self.claim(ref="two"),authorize=self.yes,frames=self.frames),"held")
        self.assertEqual(self.dials,1)
        self.assertEqual(len(self.s.frames),2)
        await self.output.close()
        self.assertTrue(self.s.closed)
        self.assertEqual(self.unpublished,"fixture-pub")

    async def test_opening_primes_only_zero_pcm_before_speech(self):
        with patch('shared_gallery_audio.asyncio.sleep',new=AsyncMock()):
            self.assertTrue(await self.output.prime_opening())
        self.assertEqual(len(self.s.frames),30)
        self.assertTrue(all(len(f.data)==480 and not any(f.data) for f in self.s.frames))
        self.assertEqual(self.dials,0)
        self.assertEqual(await self.output.play_claim(self.claim(),authorize=self.yes,frames=self.frames),'local-playout')
        self.assertFalse(await self.output.prime_opening())

    async def test_opening_priming_holds_on_transport_drift_or_late_start(self):
        self.clock=START+90000
        self.assertFalse(await self.output.prime_opening())
        self.clock=START
        original=self.s.capture_frame
        async def drift(frame):
            await original(frame)
            self.clock=START+90000
        self.s.capture_frame=drift
        with patch('shared_gallery_audio.asyncio.sleep',new=AsyncMock()):
            self.assertFalse(await self.output.prime_opening())
        self.assertTrue(self.output.closed);self.assertEqual(len(self.s.frames),1);self.assertEqual(self.dials,0)
    async def test_wrong_room_expired_and_revoked_never_start_provider(self):
        for c in [self.claim(key="wrong"),self.claim(cue="close"),self.claim(cue=[]),self.claim(expiry=START)]:
            self.assertEqual(await self.output.play_claim(c,authorize=self.yes,frames=self.frames),"held")
        self.assertEqual(await self.output.play_claim(self.claim(),authorize=self.no,frames=self.frames),"held")
        self.assertEqual(self.dials,0)
        self.assertTrue(self.output.closed)
    async def test_midstream_expiry_clears_queued_audio_and_holds_followups(self):
        async def partial():
            self.dials+=1
            yield bytes(960)
            self.clock=START+120000
            yield bytes(960)
        self.assertEqual(await self.output.play_claim(self.claim(),authorize=self.yes,frames=partial),"reconcile")
        self.assertEqual(len(self.s.frames),1)
        self.assertEqual(self.s.clear_count,1)
        self.assertEqual(await self.output.play_claim(self.claim(cue="guided-look",ref="new",expiry=START+360000),
                                                     authorize=self.yes,frames=self.frames),"held")
        self.assertEqual(self.dials,1)
    async def test_provider_failure_never_redials_or_substitutes(self):
        async def bad():
            self.dials+=1
            yield bytes(960)
            raise RuntimeError("fixture fault")
        self.assertEqual(await self.output.play_claim(self.claim(),authorize=self.yes,frames=bad),"reconcile")
        self.assertEqual(await self.output.play_claim(self.claim(ref="new"),authorize=self.yes,frames=self.frames),"held")
        self.assertEqual(self.dials,1)
    async def test_question_fallback_does_not_overlap_reviewed_question(self):
        self.clock=START+600000
        fallback=self.claim(cue="question-fallback",expiry=START+840000)
        self.assertEqual(await self.output.play_claim(fallback,authorize=self.yes,frames=self.frames),"local-playout")
        question=self.claim(cue="question-1",ref="other",expiry=START+840000)
        self.assertEqual(await self.output.play_claim(question,authorize=self.yes,frames=self.frames),"held")

    def packet(self, speech="Notice the light on the brass."):
        return {"claim": {"occurrenceKey":KEY,"cue":"first-look",
                         "claimRef":"339fc640-80d0-472a-9d92-ea2d1bcd8f94",
                         "speechSha256":hashlib.sha256(speech.encode("utf-8")).hexdigest(),
                         "expiresAtMs":START+120000}, "speech":speech}

    def test_exact_wire_format_and_digest(self):
        packet=self.packet("Café — a second look.")
        decoded=decode_prepared_speech(packet,KEY,START)
        self.assertEqual(decoded[1],packet["speech"])
        self.assertIsNone(decode_prepared_speech({**packet,"speech":"Changed"},KEY,START))
        self.assertIsNone(decode_prepared_speech({**packet,"providerReceiptId":"not-authority"},KEY,START))
        for change in [{"claimRef":"wrong"},{"expiresAtMs":START+900000},{"cue":[]},
                       {"occurrenceKey":"wrong"},{"speechSha256":"A"*64}]:
            self.assertIsNone(decode_prepared_speech(
                {**packet,"claim":{**packet["claim"],**change}},KEY,START))
        self.assertIsNone(decode_prepared_speech(self.packet("𐐀"*301),KEY,START))
        self.assertIsNone(decode_prepared_speech(self.packet("a\n"),KEY,START))
        self.assertIsNone(decode_prepared_speech(packet,KEY,START+1))

    async def test_exact_prepared_speech_consumed_before_provider_and_held_across_restart(self):
        packet=self.packet()
        consumed=set()
        sequence=[]
        async def consume(claim,speech):
            sequence.append("consume")
            self.assertEqual(speech,packet["speech"])
            self.assertEqual(claim.speech_sha256,packet["claim"]["speechSha256"])
            if claim.claim_ref in consumed:
                return False
            consumed.add(claim.claim_ref)
            return True
        async def provider(connect,key,speech):
            sequence.append("provider")
            self.assertEqual(speech,packet["speech"])
            yield bytes(960)
        with patch("shared_gallery_audio.pcm_frames",provider):
            result=await self.output.speak_prepared(packet,consume=consume,connect=None,key="fixture")
            self.assertEqual(result,"local-playout")
            self.assertEqual(sequence,["consume","provider"])
            result=await self.output.speak_prepared(packet,consume=consume,connect=None,key="fixture")
            self.assertEqual(result,"held")
            # New worker process has no in-memory claim state. Server consume
            # still refuses and prevents the canonical provider call.
            pub=SimpleNamespace(sid="restart",muted=False)
            self.output.room.local_participant.track_publications={pub.sid:pub}
            restart=SharedGalleryAudio(self.output.room,KEY,START,lambda:self.clock,
                                       source=FakeSource(),publication=pub)
            self.assertTrue(restart.bind_confirmed_transport("fixture-participant","restart"))
            self.assertEqual(await restart.speak_prepared(packet,consume=consume,connect=None,key="fixture"),"held")
            self.assertEqual(sequence,["consume","provider","consume"])

    async def test_altered_expired_or_ambiguous_prepared_speech_never_dials(self):
        calls=[]
        async def uncertain(claim,speech):
            calls.append("consume")
            raise TimeoutError("fixture")
        async def provider(*args):
            calls.append("provider")
            yield bytes(960)
        with patch("shared_gallery_audio.pcm_frames",provider):
            packet=self.packet()
            self.assertEqual(await self.output.speak_prepared({**packet,"speech":"Edited"},consume=uncertain,
                connect=None,key="fixture"),"held")
            self.clock=START+120000
            self.assertEqual(await self.output.speak_prepared(packet,consume=uncertain,connect=None,key="fixture"),"held")
            self.assertEqual(calls,[])
            self.clock=START
            self.assertEqual(await self.output.speak_prepared(packet,consume=uncertain,connect=None,key="fixture"),"reconcile")
            self.assertEqual(await self.output.speak_prepared(packet,consume=uncertain,connect=None,key="fixture"),"held")
            self.assertEqual(calls,["consume"])

    async def test_replaced_track_never_dials(self):
        self.output.publication.sid="other"
        self.assertEqual(await self.output.speak_prepared(self.packet(),consume=None,connect=None,key="fixture"),"held")
        self.assertTrue(self.output.closed)
        self.assertEqual(len(self.s.frames),0)

    async def test_removed_muted_or_extra_publication_never_dials(self):
        for change in ("removed","muted","extra","same-sid-replaced"):
            self.setUp()
            pubs=self.output.room.local_participant.track_publications
            pub=self.output.publication
            if change=="removed": pubs.clear()
            elif change=="muted": pub.muted=True
            elif change=="extra": pubs["other"]=SimpleNamespace(sid="other")
            else: pubs[pub.sid]=SimpleNamespace(sid=pub.sid,muted=False)
            consume=AsyncMock(return_value=True)
            self.assertEqual(await self.output.speak_prepared(self.packet(),consume=consume,connect=None,key="fixture"),"held")
            consume.assert_not_awaited()
            self.assertTrue(self.output.closed)

    async def test_midstream_republish_stops_audio(self):
        calls=[]
        async def consume(claim,speech):
            calls.append("consume")
            return True
        async def provider(*args):
            calls.append("provider")
            yield bytes(960)
            self.output.publication.sid="replacement"
            yield bytes(960)
        with patch("shared_gallery_audio.pcm_frames",provider):
            packet=self.packet()
            self.assertEqual(await self.output.speak_prepared(packet,consume=consume,connect=None,key="fixture"),"reconcile")
            self.assertEqual(calls,["consume","provider"])
            self.assertEqual(len(self.s.frames),1)
            self.assertTrue(self.output.closed)

    async def test_assigned_room_preflight_and_connected_room_mismatch(self):
        # SDK Room starts blank. A mismatched assigned room must fail before
        # even asking the coordinator; a different connected room cannot publish.
        room=SimpleNamespace(name="",disconnect=AsyncMock())
        ctx=SimpleNamespace(room=room,job=SimpleNamespace(room=SimpleNamespace(name="other")),connect=AsyncMock())
        gate=AsyncMock(return_value=True)
        with self.assertRaises(Unavailable):
            await attach_authorized_job(ctx,KEY,START,lambda:START,authorize_open=gate)
        self.assertEqual(gate.await_count,0)
        self.assertEqual(ctx.connect.await_count,0)
        ctx.job.room.name=ROOM_PREFIX+KEY
        async def wrong_room(**kwargs): room.name="wrong-connected-room"
        ctx.connect.side_effect=wrong_room
        with self.assertRaises(Unavailable):
            await attach_authorized_job(ctx,KEY,START,lambda:START,authorize_open=gate)
        self.assertEqual(gate.await_count,1)
        ctx.connect.assert_awaited_once()
        room.disconnect.assert_awaited_once()

if __name__=="__main__":
    unittest.main()
