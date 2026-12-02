# Stage playback receipts

Use the offline `scripts/stage-playback-receipt.cjs` report to reconcile one scheduled performance. It does not certify launch acceptance or change a schedule, replay, access, social post, or production setting.

```sh
node scripts/stage-playback-receipt.cjs approved-manifest.json receipts.json 2026-12-01T06:25:00Z
```

The approved manifest binds `programSlug`, `deploymentId`, `mediaSha256`, `mediaBytes`, `startsAt`, and `performanceEndsAt`. Use the performance window, not the full lobby/Q&A window. All timestamps are UTC with `Z`.

The receipt JSON is an array. Every record repeats `programSlug`, `deploymentId`, and `mediaSha256`, and includes `kind` and `observedAt`.

- `production-origin-get`: use a verified exact-object origin response, with `status`, `bytes`, `contentType`, and the exact `contentRange` for a 206 response. An origin range receipt (even if valid) and a full 200 response are transport evidence only. A relay JSON ticket is not a video response. If the observed request cannot be associated with the deployment and approved file, do not fill missing bindings from the manifest.
- `hosted-viewer`: use independently reviewed, timestamped hosted playback evidence. Include run-local opaque `sessionRef`, `signedIn`, and `outcome` (`completed`, `partial`, or `failed`). Include an opaque `viewerRef` on signed-in receipts. For completion, collect `firstFrameAt`, actual `playedMs`, `audioConfirmed`, and `endedConfirmed`; playback must cover the whole approved performance window without extending past it. The receipt itself may be collected later. Do not count seeks or synthetic checks. Use the same viewer reference for the same signed-in attendee across sessions. Conflicting evidence for a session, including a bound failure without sign-in, excludes that session from completion. Never store credentials, private URLs, attendee names, or conversation contents in these files.

The report validates supplied evidence structure and binding; it cannot authenticate an export, independently verify an attestation, or authorize public activation. Moderation, private handoff, replay access, exact CTA, and social receipts remain separate acceptance gates. No evidence is not a playback failure, and an elapsed window is not proof that the performance ran.
