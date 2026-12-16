"""Provider-free regression of shared cue safety; real RTC in separate fixture."""
import asyncio
import unittest
from types import SimpleNamespace
from shared_gallery_audio import SharedGalleryAudio, SpeechClaim, ROOM_PREFIX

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
        room=SimpleNamespace(name=ROOM_PREFIX+KEY,local_participant=SimpleNamespace(unpublish_track=unpublish))
        self.output=SharedGalleryAudio(room, KEY, START, lambda: self.clock, source=self.s,
                                      publication=SimpleNamespace(sid="fixture-pub"))
        self.dials=0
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

if __name__=="__main__":
    unittest.main()
