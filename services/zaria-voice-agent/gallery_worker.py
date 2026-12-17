"""An opt-in, isolated, explicit-dispatch worker; never invoked by the site.

No grants, room creation, dispatch, model sessions, or provider deployment.
Even an accepted job must receive the existing independent web startup and
speech permits before joining, publishing or dialing the exact voice.
"""
import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
import os
import re
import sys
import time

from gallery_bridge_client import BridgeConfig, GallerySpeechBridgeClient, REF
from gallery_event_runner import run_gallery_job

QA_URL = "wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud"
AGENT_NAME = "cafe-sativa-zaria-gallery-qa"


class WorkerHeld(Exception):
    """Never include a secret, provider error or private question in logs."""


@dataclass(frozen=True)
class WorkerSettings:
    bridge: BridgeConfig
    agent_deployment: str
    speech_key: str = field(repr=False)

    @property
    def start_ms(self):
        return int(self.bridge.occurrence_key.rsplit("-", 1)[1])

    @classmethod
    def read(cls, env):
        try:
            deployment = env["CS_GALLERY_QA_AGENT_DEPLOYMENT"]
            if (env.get("CS_GALLERY_QA_WORKER_ENABLED") != "true"
                    or env.get("CS_GALLERY_QA_WORKER_ENV") != "protected-preview"
                    or env.get("LIVEKIT_URL") != QA_URL
                    or env.get("CS_GALLERY_QA_AGENT_NAME") != AGENT_NAME
                    # Cloud deployment names are at most 22 characters.
                    or not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,20}[a-z0-9])?", deployment)
                    or deployment == "production"
                    or deployment != env.get("LIVEKIT_AGENT_DEPLOYMENT")
                    or any(env.get(n) not in (None, "", AGENT_NAME) for n in
                           ("LIVEKIT_AGENT_NAME", "LIVEKIT_AGENT_NAME_OVERRIDE"))
                    or env.get("LIVEKIT_TOKEN")):
                raise ValueError
            # Only provider-injected credentials for the exact QA host and a
            # separately provisioned occurrence-specific voice key. No private
            # one-to-one, Supabase service-role or production credential fallback.
            if any(not REF.fullmatch(env.get(n, "")) for n in
                   ("LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "CS_GALLERY_QA_ELEVENLABS_KEY")):
                raise ValueError
            occurrence = env["CS_GALLERY_QA_OCCURRENCE"]
            origin = env["CS_GALLERY_QA_PREVIEW_ORIGIN"]
            if not re.fullmatch(r"https://virtual-cafe-sativa-[a-z0-9]+-glyph-protocol\.vercel\.app", origin):
                raise ValueError
            dep = env["CS_GALLERY_QA_PREVIEW_DEPLOYMENT_ID"]
            if not re.fullmatch(r"dpl_[A-Za-z0-9]+", dep):
                raise ValueError
            bridge = BridgeConfig(origin, dep, env["CS_GALLERY_QA_PREVIEW_SITE_COMMIT"],
                env["CS_GALLERY_QA_DATABASE_REF"], occurrence, "cs-gallery-close-look-"+occurrence,
                env["CS_GALLERY_QA_WORKER_VERSION"], env["CS_GALLERY_QA_APPROVAL_REF"],
                env["CS_GALLERY_QA_BRIDGE_KEY_HEX"])
            settings = cls(bridge, deployment, env["CS_GALLERY_QA_ELEVENLABS_KEY"])
            if not 10**12 <= settings.start_ms < 10**13:
                raise ValueError
            return settings
        except (KeyError, TypeError, ValueError, AttributeError):
            raise WorkerHeld("Protected Gallery worker disabled or unconfigured") from None


def job_matches(job, cfg, now):
    # Job metadata is NOT authority. The coordinator independently reads the
    # assigned provider job, room SID, named deployment and ledger receipt.
    try:
        return (type(now) is int and cfg.start_ms <= now < cfg.start_ms+120000
            and job.room.name == cfg.bridge.room_id and job.agent_name == AGENT_NAME
            and job.type == 0 and job.enable_recording is False
            and bool(REF.fullmatch(job.id)) and bool(REF.fullmatch(job.dispatch_id))
            and bool(REF.fullmatch(job.room.sid)))
    except (TypeError, AttributeError):
        return False


def now_ms():
    return int(time.time()*1000)


class RequestGate:
    """One assignment at most per process; even uncertain acceptance is held.

    The durable server startup claim protects across processes and restarts.
    """
    def __init__(self, env, clock=now_ms):
        self.env, self.clock = env, clock
        self.attempted = False

    async def __call__(self, req):
        try:
            cfg = WorkerSettings.read(self.env)
            eligible = not self.attempted and job_matches(req.job, cfg, self.clock())
        except WorkerHeld:
            eligible = False
        if not eligible:
            await req.reject()
            return
        self.attempted = True
        await req.accept(name="Zaria")


def voice_socket_factory(cfg):
    """No network until the existing consumed claim calls this exact dial."""
    from dialogue import URL

    @asynccontextmanager
    async def connect(url, headers):
        if url != URL or headers != {"xi-api-key":cfg.speech_key}:
            raise WorkerHeld("Protected Gallery voice target held")
        import aiohttp

        async def reject_redirect(*_):
            raise WorkerHeld("Protected Gallery voice redirect held")

        trace = aiohttp.TraceConfig()
        trace.on_request_redirect.append(reject_redirect)
        class Socket:
            def __init__(self, ws): self.ws = ws
            async def send(self, event): await self.ws.send_json(event)
            async def receive(self): return await self.ws.receive_json()

        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=25),
                trust_env=False, cookie_jar=aiohttp.DummyCookieJar(), trace_configs=[trace]) as http:
            ws = await asyncio.wait_for(http.ws_connect(url, headers=headers, max_msg_size=530000,
                timeout=aiohttp.ClientWSTimeout(ws_close=1.0)), timeout=3)
            try:
                yield Socket(ws)
            finally:
                await asyncio.wait_for(ws.close(), timeout=1.5)
    return connect


async def execute_assigned(ctx, env, *, clock=now_ms, runner=run_gallery_job, make_socket=voice_socket_factory):
    try:
        cfg = WorkerSettings.read(env)
        if not job_matches(ctx.job, cfg, clock()):
            raise WorkerHeld("Protected Gallery assignment held")
    except WorkerHeld:
        ctx.shutdown(reason="gallery-assignment-held")
        return "held"
    # Constructing a bridge and connector is inert. The runner owns the
    # bounded join, one publish, two viewer gate, cue permits and disconnect.
    try:
        bridge, connector = GallerySpeechBridgeClient(cfg.bridge), make_socket(cfg)
    except Exception:
        ctx.shutdown(reason="gallery-assignment-held")
        return "held"
    try:
        return await runner(ctx, bridge, start_ms=cfg.start_ms,
            connect=connector, key=cfg.speech_key, now_ms=clock)
    except Exception:
        # The runner already requests shutdown on every exit; do not restart
        # or print a provider payload/exception (may contain private content).
        return "held"


async def entrypoint(ctx):
    await execute_assigned(ctx, os.environ)


# The SDK requires a module-level callback for isolated subprocesses. Loading
# this file is inert; the process-local admission guard is reset only on a
# process restart, when the coordinator's atomic durable claim still applies.
async def request_fnc(req):
    await _gate(req)


_gate = RequestGate(os.environ)


def build_server():
    WorkerSettings.read(os.environ)
    # Official named RTC session and restricted worker permissions. No AgentSession,
    # inbound listener, text publication, room deletion or automatic dispatch.
    # https://docs.livekit.io/agents/server/options/
    from livekit.agents import AgentServer, WorkerPermissions
    from livekit.protocol import models
    server = AgentServer(ws_url=QA_URL, permissions=WorkerPermissions(can_publish=True,
        can_subscribe=False, can_publish_data=False, can_update_metadata=False,
        can_publish_sources=[models.TrackSource.MICROPHONE], hidden=False),
        num_idle_processes=0, max_retry=1, drain_timeout=5, shutdown_process_timeout=8)
    # rtc_session defaults to ROOM in the pinned SDK.
    server.rtc_session(agent_name=AGENT_NAME, on_request=request_fnc)(entrypoint)
    return server


def main(argv=None):
    # No SDK CLI URL, token, production credential or direct-connect override.
    args = list(sys.argv[1:] if argv is None else argv)
    if args not in (["start"], ["probe"]):
        raise WorkerHeld("Protected Gallery worker accepts only start or probe")
    settings = WorkerSettings.read(os.environ)
    # This first bounded connection runs outside the SDK process/event loop.
    # No connection, unsigned/incorrect reply or protection denial => no
    # registration. No alternate URL, protection bypass or automatic retry.
    try:
        reachable = asyncio.run(GallerySpeechBridgeClient(settings.bridge).probe())
    except Exception:
        reachable = False
    if reachable is not True:
        raise WorkerHeld("Protected Gallery bridge reachability held")
    if args == ["probe"]:
        print("Protected Gallery bridge authenticated; reachability only")
        return
    server = build_server()
    from livekit.agents import cli
    cli.run_app(server)


if __name__ == "__main__":
    try:
        main()
    except WorkerHeld as e:
        raise SystemExit(str(e)) from None
