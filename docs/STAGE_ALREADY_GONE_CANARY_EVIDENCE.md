# Stage canary evidence: Ahnika Merlot — Already Gone

Updated December 12, 2026. This is a historical evidence register, not launch acceptance or publication authority. Keep the approval and public activation gates in [the Stage contract](STAGE_PROGRAM_AUTOMATION.md).

## Production and CTA

The [canonical public event page](https://www.cafe-sativa.com/events/ahnika-already-gone) now shows “Premiere ended,” with its original time of December 1, 2026, 06:00 UTC (midnight Central). The production event row independently matches the kickoff. The exact-track CTA on that page was previously matched against Spotify’s catalog for [“Already Gone” by Ahnika Merlot](https://open.spotify.com/track/5GrVWG25UDXuOyOBjxX0jX). The page and schedule are not audience playback receipts.

## Promotion on Café Sativa Metricool brand 7605217

A December 4 brand-scoped Metricool export independently corroborated the originating rollout’s provider-reported publication results. It does not establish logged-out public visibility or retroactive approval. Provider IDs and Metricool scheduler IDs are separate.

| Promotion | Channel | Metricool post ID | Platform identifier / permalink | Evidence class |
| --- | --- | --- | --- | --- |
| Nov. 29 flyer | Facebook | 446871082 | [Reel 1163880529356843](https://facebook.com/reel/1163880529356843) | Metricool reports published; public check inconclusive |
| Nov. 29 flyer | Instagram | 446871082 | [Reel DgV2OGnh-PD](https://www.instagram.com/reel/DgV2OGnh-PD/) | Metricool reports published; public check inconclusive |
| Nov. 30 reminder | Facebook | 438116011 | [Post 1194631929759567](https://facebook.com/1172464628642964/posts/1194631929759567) | Metricool reports published; public check inconclusive |
| Nov. 30 reminder | Instagram | 438915077 | [Post DgYpTYciPiZ](https://www.instagram.com/p/DgYpTYciPiZ/) | Metricool reports published; public check inconclusive |

The flyer ID is shared by the two channel observations; it is not two independent scheduler records. The reminder is labeled by its local promotion date. The originating discussion recorded owner approval of the promo copy/campaign; it is not a byte-exact binding of the approved caption, media, network and time. A current scheduled-only provider queue cannot prove a past post was or was not delivered. On Dec. 3, direct public retrieval was inconclusive on both networks; this is not evidence the posts were removed or failed.

For later verification, retain a brand-scoped provider export and exact approved bindings separately. Run `scripts/stage-metricool-receipt.cjs` where the required binding fields are present, then verify each Meta permalink independently. The reconciler requires the provider identifier to match the exact linked post and holds observations with nonempty first comments or enabled link shortening. Do not requeue these historical posts to resolve missing evidence.

### December 4 channel post analytics cross-check

An additional read-only query of Metricool brand 7605217's Facebook and Instagram **post analytics** (November 29–December 2, Central), separate from its planner export, returned one feed-post observation per channel. Each caption exactly matched the corresponding November 30 planner reminder. This is channel analytics evidence via Metricool, not a direct logged-out observation or retrospective approval binding.

- **Instagram — corroborated by channel analytics:** planner `438915077` and the analytics row both point to [DgYpTYciPiZ](https://www.instagram.com/p/DgYpTYciPiZ/). The analytics row supplies the Instagram media ID `18134777251696413` and reported organic reach of 5. It does not establish independent public visibility.
- **Facebook — exact destination unresolved:** planner `438116011` lists [1194631929759567](https://facebook.com/1172464628642964/posts/1194631929759567). The same caption appears in post analytics under raw ID `105363501666032_1194631943092899` with permalink [1194631943092899](https://facebook.com/1172464628642964/posts/1194631943092899). Neither permalink was independently readable on December 4. Keep both observations separate until the Page activity or a direct view confirms which post was published; the mismatch alone does not prove duplicate publication or authorize a repost.

## December 12 logged-out platform readback

Unauthenticated requests returned HTTP 200, exact on-platform canonical metadata, and event-specific copy for the flyer and reminder on each channel. This confirms public permalink resolution and post identity, not video playback, the prepublication approval binding, or the number of distinct Facebook objects created by the original dispatch.

| Promotion | Channel | Public canonical destination | Evidence |
| --- | --- | --- | --- |
| Nov. 29 flyer | Facebook | [Reel 1163880529356843](https://www.facebook.com/reel/1163880529356843) | Facebook declares video `1163880529356843` as canonical and identifies the Ahnika Merlot acoustic premiere. |
| Nov. 29 flyer | Instagram | [Reel DgV2OGnh-PD](https://www.instagram.com/reel/DgV2OGnh-PD/) | Instagram declares the requested shortcode as canonical; public metadata identifies `cafesativainc`, November 29, and the premiere. |
| Nov. 30 reminder | Facebook | [Post 1194631943092899](https://www.facebook.com/1172464628642964/posts/1194631943092899) | Both the analytics URL and the planner URL ending in `1194631929759567` return the premiere caption and declare the same Facebook canonical post ending in `1194631943092899`. The analytics ID is `105363501666032_1194631943092899`. Preserve both historical receipts; the different requested URLs do not establish two distinct public posts or verify the provider's account-ID mapping. |
| Nov. 30 reminder | Instagram | [Post DgYpTYciPiZ](https://www.instagram.com/p/DgYpTYciPiZ/) | Instagram declares the requested shortcode as canonical; public metadata identifies `cafesativainc`, November 30, and “Already Gone.” Metricool analytics reports media ID `18134777251696413` for this post. |

The current event page still presents the same exact Spotify track; Spotify’s oEmbed response confirms the title and track ID. Separately, [the existing YouTube Art Track](https://www.youtube.com/watch?v=MvGtyBR1z_4) returns “Already Gone” / “Ahnika Merlot - Topic” through YouTube oEmbed. This does not change the event page CTA.

## December 5 production interaction ledger check

A read-only aggregate checked the dedicated `ahnika-already-gone` room from doors (December 1 at 05:45 UTC) up to, but not including, the production event's stored end (06:16:39.700 UTC). Exactly one matching room was present. Its production ledger contained zero persisted Lounge chat messages, Stage host questions, or Stage premiere reports created during that window. No attendee identifiers or message contents were read.

This does not establish that nobody attended, that chats or moderation were exercised, or that the service failed. It does establish that these production records cannot serve as evidence of a staffed interaction. Host moderation and private handoff remain unverified; do not reopen the historical room or backfill exercise traffic.

## Still open

- Moderation, private handoff and show-phase behavior on the protected deployment with two real, separately signed-in attendees, a scoped moderator, and server writes isolated from production.
- Audience playback evidence and full-show automatic VIP capture. Production recognizes one already registered archive, but there is no matching as-aired recorder receipt. Preserve the existing archive.
- Exact prepublication approval bindings and provider dispatch/account mapping. Public permalink resolution is documented above; it does not close the canary or the seven-day unattended gate.
