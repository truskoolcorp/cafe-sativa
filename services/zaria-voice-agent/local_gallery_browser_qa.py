"""Loopback-only RTC publisher for the native browser regression.

Synthetic accounts, ephemeral room, local PCM; no cloud endpoint, provider
speech, production authorization, or actual hosted rehearsal receipt.
"""
import asyncio
from array import array
import hashlib
import json
import math
import sys
import time
from livekit import api, rtc
from shared_gallery_audio import SharedGalleryAudio, SpeechClaim, ROOM_PREFIX
from dialogue import SAMPLE_RATE

URL = "ws://127.0.0.1:7880"


def emit(stage, **fields):
    print(json.dumps(dict(stage=stage, **fields), separators=(",", ":")), flush=True)


def token(room, identity, worker=False):
    return (api.AccessToken("devkey", "secret").with_identity(identity)
            .with_kind("agent" if worker else "standard")
            .with_grants(api.VideoGrants(room_join=True, room=room,
                                         can_publish=worker, can_subscribe=not worker,
                                         can_publish_data=False)).to_jwt())


async def command(expected):
    received = await asyncio.to_thread(sys.stdin.readline)
    assert received.strip() == expected, "unexpected fixture command"


def digest(value):
    return hashlib.sha256(json.dumps(value, separators=(",", ":")).encode()).hexdigest()


async def main():
    now = lambda: int(time.time() * 1000)
    start = now()
    key = "339fc640-80d0-472a-9d92-ea2d1bcd8f88-" + str(start)
    room_name = ROOM_PREFIX + key
    names = ("browser-guest-one", "browser-guest-two", "browser-fixture-moderator")
    emit("tickets", roomName=room_name, tickets=[token(room_name, n) for n in names])
    room = rtc.Room()
    output = None
    command_task = None
    try:
        await command("join")
        async with api.LiveKitAPI(url="http://127.0.0.1:7880", api_key="devkey", api_secret="secret") as lk:
            before = (await lk.room.list_participants(api.ListParticipantsRequest(room=room_name))).participants
            assert len(before) == 3 and {p.identity for p in before} == set(names)
            assert len({p.sid for p in before}) == 3 and all(not p.tracks for p in before)
            assert all(p.permission.can_subscribe and not p.permission.can_publish and
                       not p.permission.can_publish_data for p in before)
            guest_sids = {p.identity: p.sid for p in before}
            emit("audience-admitted", guestCount=2, moderatorCount=1)
            await room.connect(URL, token(room_name, "browser-fixture-host", True), rtc.RoomOptions(auto_subscribe=False))

            async def authorize_open(occurrence):
                return occurrence == key

            output = await SharedGalleryAudio.attach(room, key, start, now, authorize_open=authorize_open)
            # Match the actual bridge: publish acknowledgment alone can precede
            # the provider roster update. One bounded subscriber acknowledgment,
            # one independent readback, and no republishing or retry.
            initial_sid = output.publication.sid
            remaining = (start + 120000 - now()) / 1000
            assert remaining > 0
            async with asyncio.timeout(min(3, remaining)):
                await output.publication.wait_for_subscription()
            assert output.publication.sid == initial_sid and now() < start + 120000
            participants = (await lk.room.list_participants(api.ListParticipantsRequest(room=room_name))).participants
            hosts = [p for p in participants if p.identity == "browser-fixture-host"]
            guests = [p for p in participants if p.identity in names]
            assert len(participants) == 4 and len({p.sid for p in participants}) == 4
            assert len(guests) == 3 and {p.identity: p.sid for p in guests} == guest_sids
            assert all(not p.tracks for p in guests)
            assert len(hosts) == 1 and len(hosts[0].tracks) == 1, "single host publication not observed"
            host, track = hosts[0], hosts[0].tracks[0]
            assert host.sid == room.local_participant.sid
            assert track.sid == initial_sid and track.name == "cafe-sativa-zaria-gallery-event"
            assert track.type == 0 and track.source == 2 and not track.muted
            assert output.bind_confirmed_transport(host.sid, track.sid)
            emit("sealed", binding={"participantSha256": digest(host.sid), "trackSha256": digest(track.sid)})
            # The browser opens only after actual native clock observations.
            # Priming uses the actual worker's bounded silent-frame path.
            command_task = asyncio.create_task(command("speak"))
            while not command_task.done():
                assert await output.prime_opening(), "silent preflight held"
                if not command_task.done():
                    await asyncio.sleep(.2)
            await command_task
            claim = SpeechClaim(key, "first-look", "local-browser-fixture", start + 120000)

            async def authorize(c):
                return c == claim and output._transport_current()

            async def tone():
                pcm = array("h", (int(math.sin(i / SAMPLE_RATE * 2 * math.pi * 440) * 4800) for i in range(480))).tobytes()
                for _ in range(150):
                    yield pcm
                    await asyncio.sleep(.02)

            result = await output.play_claim(claim, authorize=authorize, frames=tone)
            assert result == "local-playout"
            assert await output.play_claim(claim, authorize=authorize, frames=tone) == "held"
            emit("played", result=result)
            await command("close")
    finally:
        if command_task is not None and not command_task.done():
            command_task.cancel()
        if output is not None:
            await output.close()
        await room.disconnect()


if __name__ == "__main__":
    asyncio.run(asyncio.wait_for(main(), timeout=80))
