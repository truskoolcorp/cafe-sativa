import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

from gallery_event_runner import run_gallery_job

START=1797706800000


class RunnerTests(unittest.IsolatedAsyncioTestCase):
    def setup(self,plan=("tally","question-1","question-2"),fail=None,drift=False):
        clock=[START]
        seen=[]
        audio=SimpleNamespace(_transport_current=lambda: not (drift and clock[0]>=START+10000),
                              abort=Mock(),close=AsyncMock())
        bridge=SimpleNamespace(attach_job=AsyncMock(return_value=audio),question_plan=AsyncMock(return_value=plan))
        async def speak(a,cue,**kw):
            self.assertIs(a,audio)
            seen.append((cue,clock[0]-START))
            clock[0]+=500
            return "held" if cue==fail else "local-playout"
        bridge.speak_cue=AsyncMock(side_effect=speak)
        ctx=SimpleNamespace(room=SimpleNamespace(disconnect=AsyncMock()),shutdown=Mock())
        async def sleep(s): clock[0]+=max(1,round(s*1000))
        async def run(): return await run_gallery_job(ctx,bridge,start_ms=START,connect=None,key="fixture",now_ms=lambda:clock[0],sleep=sleep)
        return run,seen,clock,ctx,bridge,audio

    async def test_full_timed_show_with_two_reviewed_answers_and_hard_close(self):
        run,seen,clock,ctx,bridge,audio=self.setup()
        self.assertEqual(await run(),"local-program-playout")
        self.assertEqual(seen,[("first-look",0),("guided-look",120000),("second-look",360000),
                              ("tally",600000),("question-1",600500),("question-2",601000),("close",840000)])
        self.assertEqual(clock[0],START+900000)
        bridge.question_plan.assert_awaited_once(); audio.close.assert_awaited_once();ctx.room.disconnect.assert_awaited_once();ctx.shutdown.assert_called_once()

    async def test_explicit_empty_review_uses_only_verified_fallback(self):
        run,seen,_,_,_,_=self.setup(plan=("question-fallback",))
        self.assertEqual(await run(),"local-program-playout")
        self.assertEqual([c for c,_ in seen],["first-look","guided-look","second-look","question-fallback","close"])

    async def test_unavailable_plan_is_not_empty_and_never_wraps_as_success(self):
        run,seen,_,ctx,bridge,audio=self.setup(plan=None)
        self.assertEqual(await run(),"held")
        self.assertEqual([c for c,_ in seen],["first-look","guided-look","second-look"])
        bridge.question_plan.assert_awaited_once();audio.close.assert_awaited_once();ctx.shutdown.assert_called_once()

    async def test_denied_cue_and_track_drift_stop_without_retry(self):
        for args in ({"fail":"guided-look"},{"drift":True}):
            run,seen,_,ctx,bridge,audio=self.setup(**args)
            self.assertEqual(await run(),"held")
            self.assertEqual([c for c,_ in seen],["first-look","guided-look"] if args.get("fail") else ["first-look"])
            bridge.question_plan.assert_not_awaited();audio.close.assert_awaited_once();ctx.room.disconnect.assert_awaited_once()

    async def test_late_job_never_restarts_opening(self):
        run,seen,clock,ctx,bridge,audio=self.setup()
        clock[0]=START+120000
        self.assertEqual(await run(),"held")
        self.assertEqual(seen,[]);bridge.attach_job.assert_not_awaited();audio.close.assert_not_awaited();ctx.shutdown.assert_called_once()
