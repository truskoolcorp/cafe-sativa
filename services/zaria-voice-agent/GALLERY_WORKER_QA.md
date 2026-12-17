# Gallery-only worker package — protected rehearsal

This package is not a deployment or release approval. It does not replace
the existing Zaria private voice service. No public route, provider setting,
grant, occurrence, approval, or paid provider invocation is changed here.

## Build and evidence

From a clean checkout of the reviewed exact commit in
`services/zaria-voice-agent`, prepare a **new**, empty-path build context:

```sh
python prepare_gallery_qa_context.py /path/to/new-gallery-context
```

The generated `Dockerfile` and manifest are specific to the Gallery worker.
The allowlist contains only the six runtime modules, dependency file and
Dockerfile. It never traverses the repository or copies `.env`, private
service entrypoints, deployment identity files, test fixtures or credentials.
The manifest binds each staged file to its SHA-256. Use the exact reviewed
commit and compare the manifest to the Git source; a hash alone is not approval.

CI builds this context and exercises the actual image as UID 10001 with no
network or credentials. It checks startup refuses the unconfigured worker,
constructs the pinned SDK with synthetic data only, and verifies the exact
runtime source hashes. The existing two local WebRTC subscribers are tested
separately. Neither result is a hosted audience receipt.

## Deployment boundary

The intended agent dispatch name is `cafe-sativa-zaria-gallery-qa` in the
separate Café Sativa Zaria QA project. Only a separately authorized named
non-production deployment is accepted. Do not deploy to the existing
`cafe-sativa-zaria` agent, create a new agent or deployment, change project
settings, promote a preview, or enable recording on the basis of this file.
Do not assume the account permits named deployments without cost.

The container's only registration command is `python gallery_worker.py start`.
With the exact authorized protected-preview configuration, `python
gallery_worker.py probe` performs a single bounded, signed reachability
challenge without registering with LiveKit, touching the ledger or dialing
a voice provider. `start` requires the same successful challenge before SDK
construction. A denied preview or wrong scoped signature holds registration;
no preview protection is changed. A successful challenge proves neither
operator approval, database writes, provider dispatch nor listener playback.
LiveKit Cloud injects its own `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
`LIVEKIT_API_SECRET` and `LIVEKIT_AGENT_DEPLOYMENT`; never bake or copy those
into the image. Named deployments share their agent's environment secrets,
so keep this worker separate with independently authorized credentials.
The worker refuses missing, production, wrong project or mismatched values.

Separately provisioned configuration (names only; never place values in Git):

- `CS_GALLERY_QA_WORKER_ENABLED`, `CS_GALLERY_QA_WORKER_ENV`
- `CS_GALLERY_QA_AGENT_NAME`, `CS_GALLERY_QA_AGENT_DEPLOYMENT`
- `CS_GALLERY_QA_PREVIEW_ORIGIN`, `CS_GALLERY_QA_PREVIEW_DEPLOYMENT_ID`,
  `CS_GALLERY_QA_PREVIEW_SITE_COMMIT`, `CS_GALLERY_QA_DATABASE_REF`
- `CS_GALLERY_QA_OCCURRENCE`, `CS_GALLERY_QA_WORKER_VERSION`,
  `CS_GALLERY_QA_APPROVAL_REF`
- `CS_GALLERY_QA_BRIDGE_KEY_HEX` (occurrence-scoped HMAC),
  `CS_GALLERY_QA_ELEVENLABS_KEY` (separately authorized)

Before any actual hosted attempt, the existing protected coordinator must
independently validate the exact deployment, database, occurrence, provider
job and track, authorization and approved cues. Confirm protected server
connectivity through the approved workflow; no protection bypass is embedded
in this image. A missing credential, mismatched deployment or absent approval
holds the program. No retries or alternative voice provider are implied.
Use separately signed-in audience sessions and the existing accountable
moderator acceptance path. Preserve redacted provider and listener receipts;
do not promote or advertise from a build/test receipt.

Provider references:

- https://docs.livekit.io/deploy/agents/builds/
- https://docs.livekit.io/deploy/agents/deployments/
