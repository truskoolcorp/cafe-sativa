"""Two distinct local subscribers hear one Gallery track. No provider, no real accounts."""
import asyncio
from array import array
import math
import time
from livekit import api, rtc
from shared_gallery_audio import SharedGalleryAudio, SpeechClaim, ROOM_PREFIX
from dialogue import SAMPLE_RATE

URL="ws://127.0.0.1:7880"

def token(room, identity, worker=False):
    return (api.AccessToken("devkey","secret").with_identity(identity)
            .with_kind("agent" if worker else "standard")
            .with_grants(api.VideoGrants(room_join=True,room=room,can_publish=worker,
                                       can_subscribe=not worker,can_publish_data=False)).to_jwt())

def listener(room):
    future=asyncio.get_running_loop().create_future()
    tasks=set()
    subscribed=asyncio.Event()
    async def consume(track, sid):
        stream=rtc.AudioStream(track=track,sample_rate=SAMPLE_RATE,num_channels=1)
        try:
            async for event in stream:
                if max((abs(x) for x in event.frame.data),default=0)>250:
                    if not future.done(): future.set_result(sid)
                    break
        finally:
            await stream.aclose()
    @room.on("track_subscribed")
    def on_track(track,pub,participant):
        if participant.identity=="gallery-worker":
            subscribed.set()
            t=asyncio.create_task(consume(track,pub.sid))
            tasks.add(t)
            t.add_done_callback(tasks.discard)
    return future,tasks,subscribed

async def verify():
    now=lambda:int(time.time()*1000)
    start=now()
    key="339fc640-80d0-472a-9d92-ea2d1bcd8f99-"+str(start)
    room=ROOM_PREFIX+key
    host,g1,g2=rtc.Room(),rtc.Room(),rtc.Room()
    f1,t1,s1=listener(g1)
    f2,t2,s2=listener(g2)
    incoming=[]
    @host.on("track_subscribed")
    def on_inbound(*args): incoming.append(True)
    output=None
    async def approved_open(value): return value==key
    async def approve(claim): return claim.occurrence_key==key and claim.claim_ref=="test-claim"
    async def tone():
        data=array("h",(int(math.sin(i/SAMPLE_RATE*2*math.pi*440)*4800) for i in range(480))).tobytes()
        for _ in range(60):
            yield data
            await asyncio.sleep(.02)
    try:
        await g1.connect(URL,token(room,"gallery-guest-one"))
        await g2.connect(URL,token(room,"gallery-guest-two"))
        await host.connect(URL,token(room,"gallery-worker",True),rtc.RoomOptions(auto_subscribe=False))
        output=await SharedGalleryAudio.attach(host,key,start,now,authorize_open=approved_open)
        await asyncio.wait_for(asyncio.gather(s1.wait(),s2.wait()),timeout=5)
        claim=SpeechClaim(key,"first-look","test-claim",start+120000)
        assert await output.play_claim(claim,authorize=approve,frames=tone)=="local-playout"
        ids=await asyncio.wait_for(asyncio.gather(f1,f2),timeout=5)
        assert ids==[output.publication.sid,output.publication.sid],ids
        assert await output.play_claim(claim,authorize=approve,frames=tone)=="held"
        assert not incoming
        print("PASS: two distinct local guest subscriptions received non-silent PCM from the same Gallery track; duplicate cue held")
    finally:
        if output is not None: await output.close()
        tasks=t1|t2
        for t in tasks:t.cancel()
        await asyncio.gather(*tasks,return_exceptions=True)
        await asyncio.gather(*(r.disconnect() for r in (host,g1,g2)),return_exceptions=True)

if __name__=="__main__":
    async def main():
        async with asyncio.timeout(40): await verify()
    asyncio.run(main())
