"""Provider-free request/assignment regressions; real SDK construction in CI."""
import asyncio
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from gallery_worker import (AGENT_NAME, QA_URL, RequestGate, WorkerHeld,
    WorkerSettings, build_server, execute_assigned, job_matches, main)

START=1797706800000
OCCURRENCE="339fc640-80d0-472a-9d92-ea2d1bcd8f99-"+str(START)
ROOM="cs-gallery-close-look-"+OCCURRENCE
ENV={"CS_GALLERY_QA_WORKER_ENABLED":"true","CS_GALLERY_QA_WORKER_ENV":"protected-preview",
    "LIVEKIT_URL":QA_URL,"LIVEKIT_API_KEY":"fixture-key","LIVEKIT_API_SECRET":"fixture-secret",
    "LIVEKIT_AGENT_DEPLOYMENT":"isolated","CS_GALLERY_QA_AGENT_NAME":AGENT_NAME,
    "CS_GALLERY_QA_AGENT_DEPLOYMENT":"isolated","CS_GALLERY_QA_PREVIEW_ORIGIN":"https://virtual-cafe-sativa-abc123-glyph-protocol.vercel.app",
    "CS_GALLERY_QA_PREVIEW_DEPLOYMENT_ID":"dpl_fixture","CS_GALLERY_QA_PREVIEW_SITE_COMMIT":"a"*40,
    "CS_GALLERY_QA_DATABASE_REF":"abcdefghijklmnopqrst","CS_GALLERY_QA_OCCURRENCE":OCCURRENCE,
    "CS_GALLERY_QA_WORKER_VERSION":"worker-fixture","CS_GALLERY_QA_APPROVAL_REF":"fixture",
    "CS_GALLERY_QA_BRIDGE_KEY_HEX":"ab"*32,"CS_GALLERY_QA_ELEVENLABS_KEY":"fixture-voice"}


def job(**change):
    return SimpleNamespace(**{"id":"AJ_fixture","dispatch_id":"AD_fixture","room":SimpleNamespace(name=ROOM,sid="RM_fixture"),
        "agent_name":AGENT_NAME,"type":0,"enable_recording":False,"metadata":"not authority",**change})


class WorkerTest(unittest.IsolatedAsyncioTestCase):
    def test_exact_preview_target_and_no_fallback(self):
        cfg=WorkerSettings.read(ENV)
        self.assertEqual(cfg.bridge.room_id,ROOM)
        self.assertEqual(cfg.start_ms,START)
        self.assertNotIn(ENV["CS_GALLERY_QA_ELEVENLABS_KEY"],repr(cfg))
        self.assertNotIn(ENV["CS_GALLERY_QA_BRIDGE_KEY_HEX"],repr(cfg))
        bad=[{"CS_GALLERY_QA_WORKER_ENABLED":"false"},{"CS_GALLERY_QA_WORKER_ENV":"production"},
            {"LIVEKIT_URL":"wss://other.livekit.cloud"},{"LIVEKIT_AGENT_DEPLOYMENT":""},
            {"LIVEKIT_AGENT_DEPLOYMENT":"production","CS_GALLERY_QA_AGENT_DEPLOYMENT":"production"},
            {"LIVEKIT_AGENT_DEPLOYMENT":"other"},{"CS_GALLERY_QA_AGENT_NAME":"cafe-sativa-zaria"},
            {"LIVEKIT_AGENT_DEPLOYMENT":"a"*23,"CS_GALLERY_QA_AGENT_DEPLOYMENT":"a"*23},
            {"LIVEKIT_AGENT_NAME_OVERRIDE":"other"},{"LIVEKIT_AGENT_NAME":"other"},{"LIVEKIT_TOKEN":"other"},
            {"LIVEKIT_API_SECRET":""},{"CS_GALLERY_QA_ELEVENLABS_KEY":"","CS_ZARIA_ELEVENLABS_KEY":"old"},
            {"CS_GALLERY_QA_DATABASE_REF":"nwfxvhqbjtfvoopcadff"},{"CS_GALLERY_QA_PREVIEW_ORIGIN":"https://www.cafe-sativa.com"},
            {"CS_GALLERY_QA_PREVIEW_ORIGIN":"https://virtual-cafe-sativa-glyph-protocol.vercel.app"},
            {"CS_GALLERY_QA_PREVIEW_ORIGIN":"https://gallery-test.vercel.app"},
            {"CS_GALLERY_QA_PREVIEW_DEPLOYMENT_ID":"fixture"},{"CS_GALLERY_QA_PREVIEW_SITE_COMMIT":"bad"},
            {"CS_GALLERY_QA_BRIDGE_KEY_HEX":"short"},{"CS_GALLERY_QA_OCCURRENCE":"bad"}]
        for change in bad:
            with self.subTest(change=list(change)):
                with self.assertRaises(WorkerHeld): WorkerSettings.read({**ENV,**change})
        for missing in ENV:
            with self.subTest(missing=missing):
                with self.assertRaises(WorkerHeld): WorkerSettings.read({k:v for k,v in ENV.items() if k!=missing})

    def test_job_scope_and_time_not_metadata(self):
        cfg=WorkerSettings.read(ENV)
        self.assertTrue(job_matches(job(),cfg,START))
        self.assertTrue(job_matches(job(metadata="forged unrelated metadata"),cfg,START+119999))
        for j in (job(agent_name="other"),job(type=1),job(enable_recording=True),job(dispatch_id=""),
                  job(id=""),job(room=SimpleNamespace(name="other",sid="RM_fixture")),job(room=SimpleNamespace(name=ROOM,sid=""))):
            self.assertFalse(job_matches(j,cfg,START))
        for instant in (START-1,START+120000,True,float(START)):
            self.assertFalse(job_matches(job(),cfg,instant))

    async def test_request_gate_accepts_one_matching_job_and_no_repeat(self):
        gate=RequestGate(ENV,lambda:START)
        invalid=SimpleNamespace(job=job(agent_name="other"),accept=AsyncMock(),reject=AsyncMock())
        await gate(invalid);invalid.reject.assert_awaited_once();invalid.accept.assert_not_awaited()
        req=SimpleNamespace(job=job(),accept=AsyncMock(),reject=AsyncMock())
        await asyncio.gather(gate(req),gate(req))
        req.accept.assert_awaited_once_with(name="Zaria");req.reject.assert_awaited_once()

    async def test_ambiguous_accept_is_not_retried(self):
        gate=RequestGate(ENV,lambda:START)
        req=SimpleNamespace(job=job(),accept=AsyncMock(side_effect=TimeoutError()),reject=AsyncMock())
        with self.assertRaises(TimeoutError): await gate(req)
        await gate(req);req.accept.assert_awaited_once();req.reject.assert_awaited_once()

    async def test_entrypoint_passes_exact_scope_into_runner_once(self):
        ctx=SimpleNamespace(job=job(),shutdown=Mock())
        runner=AsyncMock(return_value="local-program-playout")
        socket=Mock(return_value=object())
        clock=lambda:START
        self.assertEqual(await execute_assigned(ctx,ENV,clock=clock,runner=runner,make_socket=socket),"local-program-playout")
        runner.assert_awaited_once();socket.assert_called_once()
        args=runner.await_args.args;kw=runner.await_args.kwargs
        self.assertIs(args[0],ctx);self.assertEqual(args[1]._config.room_id,ROOM)
        self.assertEqual(kw["start_ms"],START);self.assertEqual(kw["key"],ENV["CS_GALLERY_QA_ELEVENLABS_KEY"])
        self.assertIs(kw["now_ms"],clock);ctx.shutdown.assert_not_called()

    async def test_entrypoint_holds_invalid_late_or_disabled_without_dial(self):
        for j,env,t in ((job(agent_name="other"),ENV,START),(job(),ENV,START+120000),(job(),{},START)):
            ctx=SimpleNamespace(job=j,shutdown=Mock());runner=AsyncMock();socket=Mock()
            self.assertEqual(await execute_assigned(ctx,env,clock=lambda:t,runner=runner,make_socket=socket),"held")
            runner.assert_not_awaited();socket.assert_not_called();ctx.shutdown.assert_called_once_with(reason="gallery-assignment-held")

    async def test_connector_failure_before_runner_requests_shutdown(self):
        ctx=SimpleNamespace(job=job(),shutdown=Mock());runner=AsyncMock();socket=Mock(side_effect=ValueError())
        self.assertEqual(await execute_assigned(ctx,ENV,clock=lambda:START,runner=runner,make_socket=socket),"held")
        runner.assert_not_awaited();ctx.shutdown.assert_called_once_with(reason="gallery-assignment-held")

    def test_cli_overrides_and_default_disabled_never_construct_sdk(self):
        with patch("gallery_worker.build_server") as build:
            for argv in ([],["dev"],["connect"],["start","--url","wss://other.livekit.cloud"]):
                with self.assertRaises(WorkerHeld): main(argv)
            build.assert_not_called()
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaises(WorkerHeld): build_server()

    def test_start_holds_before_sdk_construction_on_probe_denial(self):
        with patch.dict(os.environ,ENV,clear=True), patch("gallery_worker.build_server") as build, \
                patch("gallery_worker.GallerySpeechBridgeClient.probe",new_callable=AsyncMock,return_value=False) as probe:
            with self.assertRaisesRegex(WorkerHeld,"reachability held"): main(["start"])
            probe.assert_awaited_once_with(AGENT_NAME,ENV["LIVEKIT_AGENT_DEPLOYMENT"]);build.assert_not_called()

    def test_probe_only_authenticates_never_constructs_sdk(self):
        with patch.dict(os.environ,ENV,clear=True), patch("gallery_worker.build_server") as build, \
                patch("gallery_worker.GallerySpeechBridgeClient.probe",new_callable=AsyncMock,return_value=True) as probe, \
                patch("builtins.print"):
            main(["probe"])
            probe.assert_awaited_once_with(AGENT_NAME,ENV["LIVEKIT_AGENT_DEPLOYMENT"]);build.assert_not_called()

    def test_probe_exception_is_held_without_disclosing_provider_details(self):
        with patch.dict(os.environ,ENV,clear=True), patch("gallery_worker.build_server") as build, \
                patch("gallery_worker.GallerySpeechBridgeClient.probe",new_callable=AsyncMock,side_effect=RuntimeError("private fixture")) as probe:
            with self.assertRaisesRegex(WorkerHeld,"^Protected Gallery bridge reachability held$"): main(["start"])
            probe.assert_awaited_once_with(AGENT_NAME,ENV["LIVEKIT_AGENT_DEPLOYMENT"]);build.assert_not_called()

    async def test_real_sdk_construction_and_job_shape_no_registration(self):
        try:
            from livekit.agents import AgentServer
            from livekit.protocol import agent, models
        except ImportError:
            if os.getenv("CS_GALLERY_REQUIRE_REAL_SDK_TEST")=="true": raise
            self.skipTest("SDK construction runs in CI")
        assigned=agent.Job(id="AJ_fixture",dispatch_id="AD_fixture",room=models.Room(name=ROOM,sid="RM_fixture"),
            agent_name=AGENT_NAME,type=0,enable_recording=False)
        self.assertTrue(job_matches(assigned,WorkerSettings.read(ENV),START))
        with patch.dict(os.environ,ENV,clear=True):
            server=build_server()
            self.assertIsInstance(server,AgentServer)
            self.assertEqual(server._agent_name,AGENT_NAME)
            self.assertFalse(server._permissions.can_subscribe)
            self.assertFalse(server._permissions.can_publish_data)
            self.assertFalse(server._permissions.can_update_metadata)
            self.assertEqual(server._permissions.can_publish_sources,[models.TrackSource.MICROPHONE])
            # No call to server.run / cli.run_app, network or provider account.


if __name__=="__main__": unittest.main()
