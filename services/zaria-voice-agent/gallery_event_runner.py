"""Protected, explicit-dispatch Gallery job runner; not a registration.

Only the exact existing attached worker bridge can select/consume speech.
No participant input, locally invented response, provider retry or new room.
"""
import asyncio
import time

from gallery_bridge_client import GallerySpeechBridgeClient


async def run_gallery_job(ctx, bridge: GallerySpeechBridgeClient, *, start_ms, connect, key,
                          now_ms=lambda: int(time.time()*1000), sleep=asyncio.sleep):
    """Run exactly one 15-minute occurrence, including the actual job cleanup.

    The server independently approves every spoken cue and decides whether
    a tally/one or two questions or the verified observation is eligible.
    `local-playout` is not evidence that either guest actually heard speech.
    """
    audio=None
    outcome="held"
    wrap_played=False
    last=now_ms()
    close_ms=start_ms+900000 if type(start_ms) is int else 0

    async def wait_phase(open_ms, end_ms):
        nonlocal last
        while True:
            current=now_ms()
            if current<last or current>=end_ms or not audio._transport_current():
                return False
            last=current
            if current>=open_ms:
                return True
            await sleep(min(1,(open_ms-current)/1000))

    async def speak(cue):
        return await bridge.speak_cue(audio,cue,connect=connect,key=key)=="local-playout"

    try:
        if (type(start_ms) is not int or not key or not start_ms<=last<start_ms+120000):
            return outcome
        # Monotonic outer timeout protects the job even if the wall clock
        # stalls or jumps backwards. Each speech has its own tighter guard.
        async with asyncio.timeout((close_ms-last)/1000):
            audio=await bridge.attach_job(ctx,start_ms,now_ms)
            if audio is None:
                return outcome
            for cue,opens,ends in (("first-look",0,120), ("guided-look",120,360), ("second-look",360,600)):
                if not await wait_phase(start_ms+opens*1000,start_ms+ends*1000) or not await speak(cue):
                    return outcome
            if not await wait_phase(start_ms+600000,start_ms+840000):
                return outcome
            plan=await bridge.question_plan()
            if plan is None:
                return outcome
            for cue in plan:
                if not await wait_phase(start_ms+600000,start_ms+840000) or not await speak(cue):
                    return outcome
            if not await wait_phase(start_ms+840000,close_ms) or not await speak("close"):
                return outcome
            wrap_played=True
            # Keep the protected worker available through the scheduled
            # close, but never speak another cue or reset the event clock.
            while now_ms()<close_ms:
                if not audio._transport_current() or now_ms()<last:
                    return outcome
                last=now_ms()
                await sleep(min(1,max(0,(close_ms-last)/1000)))
            outcome="local-program-playout"
            return outcome
    except TimeoutError:
        # A timer expiry is a safety hold, not proof the close was delivered.
        return "local-program-playout" if wrap_played and now_ms()>=close_ms else outcome
    finally:
        try:
            if audio is not None:
                audio.abort()
                async with asyncio.timeout(3):
                    await audio.close()
        finally:
            try:
                async with asyncio.timeout(2):
                    await ctx.room.disconnect()
            finally:
                # JobContext.shutdown is synchronous; room disconnect is a
                # separate awaited operation. Never delete the audience room.
                ctx.shutdown(reason="gallery-job-closed")
