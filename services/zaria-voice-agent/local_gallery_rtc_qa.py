"""Two distinct local subscribers hear one Gallery track. No provider, no real accounts."""
import asyncio
from array import array
import math
import time
import hashlib
import hmac
import json
from types import SimpleNamespace
from unittest.mock import patch
from livekit import api, rtc
from livekit.agents import AutoSubscribe
from shared_gallery_audio import SharedGalleryAudio, SpeechClaim, ROOM_PREFIX
from dialogue import SAMPLE_RATE
from gallery_bridge_client import BridgeConfig, GallerySpeechBridgeClient, sign_request, verify_response

URL="ws://127.0.0.1:7880"

def token(room, identity, worker=False):
    return (api.AccessToken("devkey","secret").with_identity(identity)
            .with_kind("agent" if worker else "standard")
            .with_grants(api.VideoGrants(room_join=True,room=room,can_publish=worker,
                                       can_subscribe=not worker,can_publish_data=False)).to_jwt())

def listener(room):
    future=asyncio.get_running_loop().create_future()
    readers=[]
    subscribed=asyncio.Event()
    quiet=asyncio.Event()
    async def consume(stream, sid):
        async for event in stream:
            level=max((abs(x) for x in event.frame.data),default=0)
            if level<=250 and len(event.frame.data)>0:
                quiet.set()
            if level>250:
                if not future.done(): future.set_result(sid)
                break
    @room.on("track_subscribed")
    def on_track(track,pub,participant):
        if participant.identity=="gallery-worker":
            # Retain each stream and task until its explicit, awaited teardown.
            # A completed PCM observation isn't a completed native stream close.
            stream=rtc.AudioStream(track=track,sample_rate=SAMPLE_RATE,num_channels=1,capacity=8)
            readers.append((stream,asyncio.create_task(consume(stream,pub.sid))))
            subscribed.set()

    async def stop():
        room.off("track_subscribed",on_track)
        for stream,task in readers:
            # AudioStream.aclose waits for the native stream's pending work;
            # don't cancel a consumer while that native close is in progress.
            await stream.aclose()
            await task
        if not future.done(): future.cancel()

    return future,stop,subscribed,quiet


async def close_fixture(room_name, output, stops, rooms):
    """Strict fixture-only teardown: do not hide SDK errors or leak listeners."""
    failures=[]
    async def step(label, operation):
        try:
            async with asyncio.timeout(5):
                await operation()
        except Exception as exc:
            exc.add_note(f"RTC fixture cleanup failed: {label}")
            failures.append(exc)
    # Drain guest streams before unpublishing, then disconnect one client at
    # a time; concurrently tearing down the FFI rooms used to mask exceptions.
    for stop in stops:
        await step("subscriber stream",stop)
    if output is not None:
        await step("host publication",output.close)
    for room in rooms:
        await step("room disconnect",room.disconnect)
        if room.isconnected(): failures.append(RuntimeError("RTC fixture client remained connected"))

    async def verify_departure():
        # The read-only RoomService receipt may lag local disconnection. No
        # participant removal, reconnect, or publish retry is permitted.
        async with api.LiveKitAPI(url="http://127.0.0.1:7880",api_key="devkey",api_secret="secret") as lk:
            for _ in range(15):
                rows=(await lk.room.list_rooms(api.ListRoomsRequest(names=[room_name]))).rooms
                if not rows:
                    return
                participants=(await lk.room.list_participants(api.ListParticipantsRequest(room=room_name))).participants
                if not participants:
                    return
                await asyncio.sleep(.2)
        raise AssertionError("RTC fixture participants remained present")
    await step("independent empty roster",verify_departure)
    if failures:
        raise ExceptionGroup("RTC fixture teardown incomplete",failures)
    print("PASS: subscriber streams closed, all clients disconnected, independent room roster empty",flush=True)

async def verify():
    now=lambda:int(time.time()*1000)
    start=now()
    key="339fc640-80d0-472a-9d92-ea2d1bcd8f99-"+str(start)
    room=ROOM_PREFIX+key
    host,g1,g2=rtc.Room(),rtc.Room(),rtc.Room()
    f1,stop1,s1,_=listener(g1)
    f2,stop2,s2,_=listener(g2)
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
        host.off("track_subscribed",on_inbound)
        await close_fixture(room,output,(stop1,stop2),(g1,g2,host))


async def verify_bound_bridge(deny_consume=False):
    """Real RTC transport and locally signed coordinator responses, no provider TTS.

    The JobContext shim connects a genuinely unconnected RTC Room; this does
    not claim that a hosted provider dispatched the job or authenticated users.
    Independent room-service API reads confirm the assigned participant and
    exact publication before the synthetic coordinator seals the track.
    """
    now=lambda:int(time.time()*1000)
    start=now()
    key="339fc640-80d0-472a-9d92-ea2d1bcd8f98-"+str(start)
    room=ROOM_PREFIX+key
    host,g1,g2,mod=rtc.Room(),rtc.Room(),rtc.Room(),rtc.Room()
    f1,stop1,s1,q1=listener(g1)
    f2,stop2,s2,q2=listener(g2)
    config=BridgeConfig("https://gallery-fixture.vercel.app","fixture-preview","a"*40,
        "abcdefghijklmnopqrst",key,room,"fixture-worker","fixture-approval","ab"*32)
    client=GallerySpeechBridgeClient(config)
    startup="339fc640-80d0-472a-9d92-ea2d1bcd8f99"
    claim_ref="339fc640-80d0-472a-9d92-ea2d1bcd8f97"
    speech="Café Gallery fixture tone only."
    proof=None
    ops=[]
    dials=[]
    output=None

    async def connect(*,auto_subscribe):
        assert auto_subscribe==AutoSubscribe.SUBSCRIBE_NONE
        assert host.name=="", "pre-connect RTC name must not be used as authority"
        assert ops==["join"]
        await host.connect(URL,token(room,"gallery-worker",True),rtc.RoomOptions(auto_subscribe=False))

    ctx=SimpleNamespace(job=SimpleNamespace(id="fixture-assigned-job",room=SimpleNamespace(name=room)),
                        room=host,connect=connect)

    async def synthetic_pcm(connect,key,s):
        assert ops==["join","publish","confirm","opening-ready","opening-ready","reserve","consume"] and not deny_consume
        assert s==speech
        dials.append(True)
        data=array("h",(int(math.sin(i/SAMPLE_RATE*2*math.pi*440)*4800) for i in range(480))).tobytes()
        for _ in range(60):
            yield data
            await asyncio.sleep(.02)

    async with api.LiveKitAPI(url="http://127.0.0.1:7880",api_key="devkey",api_secret="secret") as lk:
        async def request(payload):
            nonlocal proof
            # The network transport is replaced only in this local fixture.
            # Real HTTPS/HMAC server verification remains in the website suite.
            body,headers=sign_request(config,payload,now())
            assert json.loads(body)==payload
            assert len(headers["x-cs-gallery-signature"])==64
            action=payload["action"]
            rows=(await lk.room.list_participants(api.ListParticipantsRequest(room=room))).participants
            roster={p.identity:p for p in rows}
            assert {"gallery-guest-one","gallery-guest-two","gallery-moderator"}<=set(roster)
            assert len({p.sid for p in roster.values()})==len(roster)
            assert action not in ops or (action=="opening-ready" and ops.count(action)==1)
            if action=="join":
                assert payload=={"action":"join","jobId":"fixture-assigned-job"}
                assert "gallery-worker" not in roster
                result={"startupRef":startup}
            elif action=="publish":
                p=roster["gallery-worker"]
                assert len(p.tracks)==0 and payload=={"action":"publish","jobId":"fixture-assigned-job",
                    "startupRef":startup,"participantSid":p.sid}
                result={"publish":True}
            else:
                p=roster["gallery-worker"]
                assert len(p.tracks)==1
                track=p.tracks[0]
                assert track.name=="cafe-sativa-zaria-gallery-event" and track.type==0 and track.source==2 and not track.muted
                expected={"jobId":"fixture-assigned-job","startupRef":startup,"participantSid":p.sid,"trackSid":track.sid}
                assert payload["worker"]==expected
                if action=="confirm":
                    assert proof is None
                    proof=expected
                    result={"confirmed":True}
                elif action=="opening-ready":
                    assert proof==expected and s1.is_set() and s2.is_set()
                    assert not dials and not f1.done() and not f2.done()
                    # By the second read, independent local subscribers must
                    # have received quiet PCM without starting the synth lane.
                    if ops.count(action)==1:
                        await asyncio.wait_for(asyncio.gather(q1.wait(),q2.wait()),timeout=2)
                        assert not dials and not f1.done() and not f2.done()
                    # Exercise the worker's read-only wait for a second
                    # observation. These are simulated browser receipts;
                    # the actual subscriptions and PCM below are real RTC.
                    result={"ready":ops.count(action)==1}
                elif action=="reserve":
                    assert proof==expected and payload["cue"]=="first-look"
                    assert ops.count("opening-ready")==2
                    result={"claim":{"occurrenceKey":key,"cue":"first-look","claimRef":claim_ref,
                        "speechSha256":hashlib.sha256(speech.encode()).hexdigest(),"expiresAtMs":start+120000},"speech":speech}
                else:
                    assert action=="consume" and proof==expected and payload["speech"]==speech
                    assert payload["claim"]["claimRef"]==claim_ref
                    result={"consumed":not deny_consume}
            ops.append(action)
            encoded=json.dumps(result,separators=(",",":")).encode()
            sig=headers["x-cs-gallery-signature"]
            response_mac=hmac.new(bytes.fromhex(config.key_hex),("cs-gallery-speech-response-v1\n"+sig+"\n"+
                hashlib.sha256(encoded).hexdigest()).encode(),hashlib.sha256).hexdigest()
            return verify_response(config,sig,encoded,response_mac)

        client._request=request
        try:
            await g1.connect(URL,token(room,"gallery-guest-one"))
            await g2.connect(URL,token(room,"gallery-guest-two"))
            await mod.connect(URL,token(room,"gallery-moderator"))
            output=await client.attach_job(ctx,start,now)
            assert output is not None and output.publication.sid==proof["trackSid"]
            await asyncio.wait_for(asyncio.gather(s1.wait(),s2.wait()),timeout=5)
            with patch("shared_gallery_audio.pcm_frames",synthetic_pcm):
                result=await client.speak_cue(output,"first-look",connect=None,key="fixture-only")
                assert await client.speak_cue(output,"first-look",connect=None,key="fixture-only")=="held"
            assert ops==["join","publish","confirm","opening-ready","opening-ready","reserve","consume"]
            if deny_consume:
                assert result=="held" and not dials and output.closed
                assert not f1.done() and not f2.done()
                print("PASS: denied signed consume stopped audio before the synthesis boundary; no retry")
            else:
                assert result=="local-playout" and len(dials)==1
                assert await asyncio.wait_for(asyncio.gather(f1,f2),timeout=5)==[proof["trackSid"]]*2
                print("PASS: bound join/publish/confirm/reserve/consume led to identical real track heard by two local subscribers")
        finally:
            await close_fixture(room,output,(stop1,stop2),(g1,g2,mod,host))

if __name__=="__main__":
    async def main():
        async with asyncio.timeout(40): await verify()
        async with asyncio.timeout(40): await verify_bound_bridge()
        async with asyncio.timeout(40): await verify_bound_bridge(deny_consume=True)
    asyncio.run(main())
