"""Own exactly one cancellable answer/playout task in an interruptible private room."""
import asyncio
import uuid
import logging

from core import AdmissionUnavailable, TurnUnavailable

PLAYBACK_TIMEOUT_SEC = 40
logger = logging.getLogger(__name__)

class Turns:
    def __init__(self, bridge, play, interrupt, fail, publish=None):
        self.bridge, self.play, self.interrupt, self.fail = bridge, play, interrupt, fail
        self.tasks = set()
        self.publish = publish
        self.clearing = None
        self.active = None
        self.generation = 0
        self.closed = False
        self.count = 0

    def barge_in(self):
        self.generation += 1  # invalidate waiting replies before interrupting audio
        if self.active is not None and not self.active.done():
            self.active.cancel()
            self.interrupt()
        self.active = None
        if self.clearing is not None:
            self.clearing.cancel()
        if self.publish is not None and not self.closed:
            self.clearing = asyncio.create_task(self.publish(self.generation * 2, []))

    def replace(self, utterance):
        if self.closed or not isinstance(utterance, str) or not 1 <= len(utterance.strip()) <= 1600:
            return
        self.barge_in()
        self.count += 1
        if self.count > 12 or len(self.tasks) >= 3:
            self.closed = True
            self.fail()
            return
        self.active = asyncio.create_task(self._run(self.generation, utterance))
        self.tasks.add(self.active)
        self.active.add_done_callback(self.tasks.discard)

    async def _run(self, generation, utterance):
        def current():
            return self.generation == generation and not self.closed

        event_id = str(uuid.uuid4())
        try:
            if self.publish is not None:
                reply, links = await self.bridge.answer_turn(utterance, event_id)
            else:
                reply = await self.bridge.answer(utterance, event_id)
        except TurnUnavailable:
            if current():
                logger.warning("zaria_voice_turn_unavailable phase=answer")
            return
        except Exception:
            if current():
                logger.warning("zaria_voice_turn_unavailable phase=bridge_rejected")
                self.closed = True
                self.interrupt()
                self.fail()
            return

        if not current():
            return
        if self.publish is not None:
            await self.publish(generation * 2 + 1, links)
        if not current():
            return
        try:
            # The bridge already enforces its own deadline. Playback gets a
            # separate budget so a slow answer cannot consume speaking time.
            async with asyncio.timeout(PLAYBACK_TIMEOUT_SEC):
                await self.play(reply)
        except AdmissionUnavailable:
            if current():
                logger.warning("zaria_voice_turn_unavailable phase=admission")
                self.closed = True
                self.interrupt()
                self.fail()
        except Exception:
            if current():
                logger.warning("zaria_voice_turn_unavailable phase=playback")
                self.interrupt()

    async def close(self):
        self.closed = True
        self.barge_in()
        tasks = tuple(self.tasks) + ((self.clearing,) if self.clearing is not None else ())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.wait(tasks, timeout=2)
