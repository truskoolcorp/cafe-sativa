# Stage media audio preflight (private, offline)

Run this technical check on the exact audio master and **again on the exact final encoded playback asset**, not on a preview, a URL, or an earlier export. Lossy encoding can raise true peaks even when the source measurement passes. Keep original assets unchanged; any correction is a separate, reviewed immutable export.

```sh
node scripts/qa/stage-audio-preflight.cjs /private/path/final.mp4 EXPECTED_SHA256 /usr/bin/ffmpeg /usr/bin/ffprobe
```

Use trusted installed binaries. The JSON receipt binds SHA-256, codec fingerprints, audio stream metadata, container/track/decoded sample duration, integrated LUFS, loudness range and true peak. The preliminary technical limit is reported true peak <= -1.1 dBTP (rounding margin against -1 dBTP), and silence holds. The audio track, decoded sample count, container and (where present) video track must agree within 0.25 seconds; track start offsets beyond 0.25 seconds hold. Missing track timing or ambiguous video tracks fail closed. This rejects truncated audio even if its peak is safe, but does not establish lip-sync or detect all dropouts. A missing, unreadable, oversized, changed, ambiguous, or unsupported file/measurement exits nonzero, as does a measured hold. The test does not confirm acoustic identity, subjective sound, video, synchronization, rights, canon, or viewer behavior. An exit of zero never constitutes release approval; both approval fields remain false. Record the exact receipt privately; do not expose master bytes or activate a public program from it. No production route or public policy is changed by this tool.

Run `STAGE_QA_FFMPEG=/usr/bin/ffmpeg STAGE_QA_FFPROBE=/usr/bin/ffprobe node --test tests/stage-audio-preflight.test.cjs` with FFmpeg and FFprobe installed. The dedicated CI fixture always supplies the codec paths and exercises synthetic audio and muxed playback; the general application suite runs the parser tests without requiring native codecs.
