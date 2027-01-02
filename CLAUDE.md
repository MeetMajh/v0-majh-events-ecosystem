# v0-majh-events-ecosystem — rules for anyone (person or agent) changing this code

## Binding policy: REWARDS-001 (MAJH Points, vouchers, settlement)

`MeetMajh/majh-foundry` → `00-governance/REWARDS-001-POLICY.md` (decision D-015)
governs every MAJH Point, reward, voucher, redemption and settlement, in this
app, the Car Bar close-out app, and Ralph. Where code disagrees with it, the
code is the defect. Implementation and proof:
`majh-foundry/04-evidence/rewards-001-implementation.md`.

What that means in this repository:

- **Points move only through intents.** Awards (`loyalty.earn`), claims
  (`reward.claim`), pools, valuations, voids and statements are proposed to
  `/api/intents` (or `public.propose_intent`) and approved by a second person
  in `/dashboard/admin/inbox`. Never insert promotion, prize, goodwill or
  claim rows into `points_transactions` directly — the database refuses them.
  The only direct writes allowed are the server's purchase/attendance earns
  (service role: Stripe webhook, POS) and a player's own shop redemption.
- **Spendable = `my_rewards().redeemable`, never `profiles.points_balance`.**
  The balance includes purchase points that are *pending* (no value, not
  spendable) until the accountant's valuation is approved.
- **100 points = $1.** Points are not cash: no withdrawal, transfer or sale.
  The one bridge is one way: a player may convert any wallet balance (even under the $10
  cash minimum) into points at face value with `public.convert_wallet_to_points`
  (`/api/wallet/convert`, migration 123). Those points are `wallet_conversion`, valued at
  exactly 1 cent, the player's own money (not revenue, not a prize). Never the reverse.
  Points do not expire; vouchers last 90 days and return as points.
- **Ranking points are not MAJH Points.** `tournament_results.points_awarded`
  and `tournament_player_stats.points` are standings, never converted.
- **Flow first (D-022).** Tax rates, 1099 thresholds and valuations live in
  `core.tax_rates`, `core.tax_reporting_thresholds` and `core.reward_valuation`
  with their sources. A missing tax lookup never stops a player: the platform default is
  charged, flagged in `warnings` and on the tax lines, and finance corrects afterwards.

- **Tax is multi-component** (migration 100): a provisional rate is a platform rate and is
  charged; `tax.rate_verify` marks it checked. A missing rate or registration is flagged, not
  refused (migration 119). Caribbean and other non-USD places are priced in local currency.
- **W-9 tiers** (migration 102, D-018): asked at $600 of prizes, reminded at
  $1,200, and from $1,800 a prize is refused until the W-9 is on file.
  `my_rewards().w9` drives the player banner and the verification page;
  `rewards_finance().prizes[].w9_stage` drives the prize register. Tiers live in
  `core.w9_policy` and are never edited in code.
- **W-8BEN and foreign prizes** (migration 116, D-021): a player who is not a US person files a
  W-8BEN (`/api/tax/submit-w8ben`, with the "plays only from outside the US" attestation); the
  W-9 tiers apply to US persons only. `core.tax_status(user, date)` is us | foreign | conflict |
  unknown. The policy is `foreign_source` (founder, 2026-12-08, D-022): a W-8BEN player who
  attested gets prizes at once; a prize is held (`hold_kind = 'foreign'`) only without the
  attestation, at $600+ in one prize, or for a tournament flagged
  `us_source_withholding_required`. Finance releases a hold with `loyalty.prize_hold_release`.
  A policy change is a new `core.foreign_prize_policy` row, never an edit.
- **Held prizes and W-9 review** (migration 103, D-019): a prize that would take a
  player without a W-9 to $1,800 is HELD (`core.prize_holds`, points reserved in
  the pool) and released automatically when the W-9 arrives; finance can cancel
  a hold (`loyalty.prize_hold_cancel`, four eyes). Staff list and review W-9s only
  through `tax_forms_for_review` / `review_tax_form` — forms are private to the
  player, so direct table reads return nothing.
- **Other currencies** (migrations 103, 119, 121): rewards keep their US-dollar value; outside the
  US it is converted at the day's rate (`core.reward_fx_rates`; an unchecked or expired rate is
  used with a warning) and local tax is added on top. Books stay in USD. Outside the US, VAT is
  0% while the seller is unregistered there; the flag stays quiet until rolling 12-month sales
  in that country reach `platform_config.foreign_vat_watch_usd_cents` ($25,000). The Caribbean
  and ten South American countries are set up; a new country is a jurisdiction plus a rate.
- **Cash withdrawals** (migration 122): only through `public.request_wallet_withdrawal` (atomic
  debit; $10 minimum, $2 fee under $25, amounts in `core.platform_config`), then
  `/api/wallet/withdraw` sends a Stripe Connect transfer and records it
  (`complete_wallet_withdrawal`) or refunds (`fail_wallet_withdrawal`). Never update
  `wallets` from a browser session: it has no update policy and the update silently does nothing.
  US players are paid by Stripe Connect (`lib/payouts/connect.ts`). Non-US players are paid by
  **Stripe Global Payouts** (migration 129, `lib/payouts/global.ts`, API v2 over HTTPS with a
  restricted key): a recipient set up once on a Stripe-hosted form, then a PayoutIntent per
  withdrawal (`method = 'global_payouts'`, idempotent per withdrawal), recorded with
  `mark_wallet_withdrawal_sent` and completed or refunded by `/api/stripe/global-payouts` when
  Stripe reports posted / failed / cancelled. Countries in `CAPABILITIES` there; any other country,
  or a Stripe refusal, goes to finance (pending). Without `STRIPE_GLOBAL_PAYOUTS_KEY`, finance pays. $600+ in one
  withdrawal and non-Stripe methods wait for finance (`/api/admin/withdrawals/approve`).
- **Never say "escrow" to players or organizers** (Q5, founder decision 2026-12-09): say "prize
  pool", "held for payout" or "reserved funds". MAJH is not a licensed escrow agent. Internal names
  (`escrow_accounts`, `escrow_hold`, admin screens) stay as they are.
- **Valuation is entered in CENTS per point**: $0.0099 per point is `0.9900`.

Screens: player `/dashboard/rewards`; finance `/dashboard/admin/rewards`;
journal CSV `/api/admin/rewards/journal`. Venue side: carbar-closeout `/rewards`.

## Migrations

The migration ledger for the shared Supabase project lives in
`MeetMajh/carbar-closeout` → `supabase/migrations/` (with `LEDGER.md5`). A fix
is a new migration; applied migrations are never edited. After any change to a
rewards object, re-run `carbar-closeout/scripts/probes/rewards-001-e2e.sql`.

## Types

- `tsc --noEmit` is clean (0 errors) and `.typecheck-baseline.json` is empty, so
  the gate (`pnpm run typecheck:gate`) fails on ANY new error. Keep it at zero.
- A Supabase embed such as `tournaments(...)` or `player:profiles(...)` is typed as
  an array unless the client can prove it is one-to-one. Read it with
  `one()` from `lib/supabase/one.ts`, never with a cast.
- `public.tournaments.status` is draft | registration | in_progress | completed |
  cancelled (`TournamentStatus`); anything else is refused by the database.

## Tags (migration 106)

- One platform tag table: `public.tags` + `public.content_tags`. Write only through
  `set_content_tags` (`lib/tag-actions.ts`); read `content_tags` (RLS shows tags on
  public items, or your own).
- To make a new feature taggable (streams, music, vendors...), add a row to
  `public.tag_entity_types` in a migration: its table, owner column, and public
  predicate. Do not add a `tags text[]` column to a new table.

## Platform, not one tenant

- Every save names its business (`withTenant(...)` or `tenant_id`). Since migration 115 the 34
  tables that used to default to Car Bar or MAJH take it from the parent row, else the caller's
  one business, else the old default - and each such guess is logged in `core.tenant_guesses`.
  Guesses are logged, never refused (D-022).
- Tournaments belong to MAJH Events unless `tournaments.tenant_id` names another business.
- Rewards admin pages still read `MAJH_EVENTS_TENANT_ID` as the issuer. New code
  takes the tenant from the route or session; do not add more uses of the constants
  in `lib/tenant-brands.ts`.


## Streaming (migrations 134-136, 2026-12-10)

- **Three kinds of stream, one map:** `lib/streaming/kinds.ts`. `studio` = `stream_sessions` (browser
  studio, LiveKit), `obs` = `user_streams` (OBS/encoder, Mux, and its replay), `source` = `stream_sources`
  (admin-added YouTube/Twitch/Kick). Every link goes through `watchPath(kind, id)` / `watchUrl(...)`;
  never write `/watch/...` paths or `majhevents.com` by hand.
- **What's live** is `GET /api/live` (`public.live_now()`), used by the live hub and `lib/unified-realtime.ts`.
  Pages reload it when Realtime reports a change to `stream_sessions`, `user_streams`, `stream_sources`
  or `stream_stats` (all four are in the `supabase_realtime` publication).
- **Views and likes live in the database:** `stream_view_sessions` (one row per viewer device, heartbeat
  every 30 s), `stream_likes` (one per signed-in user), counts in `stream_stats` (Realtime). Write only
  through `POST /api/watch/<kind>/<id>/view` and `/like`; show them with `<EngagementBar>`
  (`useStreamEngagement`). Never increment `total_views` or `viewer_count` from a browser: the functions
  keep those legacy columns in step.
- **Stream keys are never in a public table.** A trigger moves any key written to `user_streams`,
  `stream_sessions`, `studio_sessions`, `player_streams`, `broadcast_outputs`, `tournaments` or
  `tournament_streams` into `core.stream_credentials` and leaves `protected:<id>`. The owner reads it with
  `rpc("my_stream_key", { p_table, p_row })` (`getMyStream` already does). A Mux key is reset with Mux
  (`resetMuxStreamKey`), never made up locally.
- **Players:** studio -> `<StreamViewer>` (LiveKit); obs -> Mux Player with `mux_playback_id` live and
  `mux_vod_playback_id` for the replay (set by the Mux webhook from the asset's `live_stream_id`); source ->
  `embedSrc()` from `lib/streaming/embeds.ts` (allow-listed hosts, Twitch `parent` set from the page; never
  render saved embed HTML).
- **Studio liveness:** the broadcaster's tab posts `action: "heartbeat"` to `/api/studio/session` every 30 s;
  the database sweep (pg_cron, every minute) ends a studio stream silent for 3 minutes and drops stale viewers.
- **Recording studio streams (migration 136):** on go-live `/api/studio/session` calls `startStudioRecording`
  (`lib/streaming/recording.ts`): only while `feature_running('tstream_egress')`, a one-off Mux live stream plus
  LiveKit web egress of our own page `/overlay/studio/stream/<session>?key=` (key = HMAC of the session with the LiveKit
  secret, `lib/streaming/recorder-key.ts`; the token route gives it a hidden watch-only pass; room-composite egress failed
  with "Start signal not received" and is no longer used); admins inspect with `/api/studio/streaming-check?room=` / `?egress=`;
  when LiveKit's concurrent-recording limit is hit the recording is `waiting` (migration 187) and every heartbeat retries it;
  when the cloud recorder can't start at all (switched off, out of monthly egress minutes, busy) the Studio records on the streamer's
  device and, at End, uploads it as the stream's replay (`/api/media/video-upload` with `stream_id`; `markMediaReady` sets
  `stream_sessions.mux_vod_playback_id`, never over a cloud recording) (2026-12-26);
  `/api/cron/stream-sources-check` files missed replays every 10 min (`repairStudioRecordings`);
  **Cost guards (2026-12-17):** "Still streaming?" (`<StillThereGuard>`: no viewers, no chat, no touch for
  `studio_idle_minutes`, then `studio_idle_grace_seconds` to answer, else the stream ends; platform defaults in
  `core.platform_config`, a business overrides in `core.tenants.settings`, read with `studio_guard_settings()`, migration 188);
  browser recordings capped by `RECORDER_OPTIONS` and trimmable ("Keep the first ...") before upload; every Mux asset we
  create is `video_quality: basic`, `max_resolution_tier: 1080p` (live streams must stay plus). `recording_status` starting -> recording -> processing -> ready (or failed/off,
  with `recording_note`). The Mux webhook matches `stream_sessions.mux_stream_id`, stores `mux_vod_playback_id`
  and deletes the one-off Mux stream; `/watch/<id>` then plays the replay. Recording never blocks going live.
- **Admin-added sources are checked, not trusted:** `/api/cron/stream-sources-check` (every 10 min,
  `lib/streaming/source-check.ts`) sets `stream_sources.is_live` from YouTube (`YOUTUBE_API_KEY`), Twitch
  (`TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`) and Mux. Mux Player links (`player.mux.com/<id>`) are the standard
  for MAJH-hosted video; a recording's link (a Mux asset) is a replay and is never marked live.
- **Legacy broadcast/room/clip functions** are not callable from browsers (migration 136): `lib/streaming-actions.ts`
  checks `can_produce` / `can_manage_broadcast` with the user's session (`=== true`), then calls them with the
  service role as that user. Match viewer sessions are written server-side.
- **Setup check (admins):** `/api/studio/streaming-check` (LiveKit address/keys, Mux token, webhook secret,
  each OBS stream in Mux); `POST {"action":"repair_replays"}` fills missing replays from Mux.

## Open queue and match rooms (migration 138, ME-003 first slice)

- `/play` (games), `/play/<game>` (the queue, deep-linkable with utm_* kept as the entry's `source`),
  `/play/room/<id>` (ready check, IDs, chat, report, leave, block/report). Casual 1v1: unranked, no prizes.
- The database decides everything (switch `open_queue`, 13+ age, game ID, pairing). Join through
  `POST /api/play/join` (it also DMs the waiting player on Discord when linked); everything else is the
  player's own RPC (`room_ready`, `room_say`, `room_report`, `room_leave`, `player_block`, `queue_leave`,
  `set_game_handle`, `set_my_birthday`). Never write the queue tables directly.
- A new game is a `public.queue_games` row, never code. Re-register the Discord commands after adding one.
- **Discord (D-030: advertising and alerts, never required):** `lib/discord.ts`; slash commands `/spar` and
  `/queue` at `/api/discord/interactions` (Ed25519-verified, `DISCORD_PUBLIC_KEY`); register from the
  switchboard (`DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`). "Continue with Discord" shows only when Supabase
  has the provider on (`lib/auth/providers.ts`). OAuth and e-mail links land on `/auth/callback`.
- **Records, rematch, companion (migration 141):** `/play/history` (`my_spar_history()`: totals, per game,
  head-to-head, recent; private). Rooms show head-to-head and a Rematch button (`room_rematch`; both accept, a
  new room opens playing; both pages follow `rematch_room_id`). `components/play/play-companion.tsx` runs in the
  `/play` layout: title flash + beep + notification for the ready check, "How did it go?" when the player returns
  mid-match, timed result reminders, and a pop-out mini window (Document Picture-in-Picture) over the game.

## Friends rooms (migrations 175-177, SpellTable-style)

- `/play/friend` makes a private room (`friend_room_create(game, format)`: game required, 13+, `open_queue` running; an open
  unused room of yours is reused) and its invite link `/play/join/<code>` (8 characters, 24 hours, one friend).
  `friend_room_invite(code)` is the public preview; `friend_room_join(code)` seats the friend (blocks, age, busy checked).
- A friend room is a `match_rooms` row with `kind = 'friend'`: no game IDs, video for both players (`livekit_grant` now
  admits the players of any match room; tournament staff still watch hidden), ready check waits for the friend,
  leaving before it starts closes it, the sweep closes rooms whose invite expired, a rematch stays a friend room.
  `room_invites` has no policies: only these functions touch it.
- **Pods of 3-4 (migration 186):** `match_rooms.max_players` (2-4, picked on `/play/friend`). The link seats players until full;
  the game starts when full and all ready, or the host (seat 1) presses Start (`room_start`, 2+ all ready). Each player
  reports their own result (`core.room_settle`: one win + rest loss = winner, all draw = draw, else disputed); in a pod,
  leaving mid-game counts as a loss and play goes on. Rematch takes everyone still in the room (seats rotate).
  `my_spar_history` counts a pod once. Match video is 2x2 for pods.
- **After the result (migration 185):** the room stays together (chat; video in friends rooms) until each player leaves,
  up to 3 h; leaving is announced; "Here now / Away / Left" is Realtime presence on `presence:match-room:<id>`; a rematch
  needs the others still in the room. The companion follows a rematch once (path-driven; the old every-render follow looped).
- Match video: `<StartAudio>` unlocks phone sound; Rotate/Mirror per panel change only your own view (localStorage).

## Tournaments: referee, round gate, staff, reviews (migrations 142-148, D-038/D-039/D-040)

- **Results, disputes and standings** go through `tournament_report_result` and the database rebuild; scores by
  seat. Never write `tournament_matches` results or `tournament_player_stats` from the app.
- **Closing a round** is `completeRound(roundId, override?, reason?)` -> `tournament_round_complete`: refused while
  anything is open (shown with `<RoundGateDialog>`), unless an organizer/TO overrides with a reason (logged).
- **Results and leaderboards:** `tournament_finalize_results` (also saves the public and internal reviews).
- **Tickets:** `lib/tournament-issue-actions.ts` (openTicket, replyToTicket, updateTicket, getIssueThread) over the
  migration-146 functions. Players: `<PlayerHelp>` in the player controller. Staff: `/dashboard/staff`
  (organizer, TOs, moderators: live ticket inbox, internal notes, round check, staff designation).
- **Reviews (D-040):** `/dashboard/tournaments/<id>/review` (public + SENSITIVE internal, print/PDF) and
  `/esports/tournaments/<slug>/review` (public only). A public output never carries names, ids, e-mails or money.

## No dead links, no clicks to nowhere, no bare 404s (founder rule, 2026-12-14)

- **CI `dead-links`** (`scripts/check-dead-links.py`) fails on any internal link to a route that doesn't exist and on
  `href="#"` / `onClick={() => {}}`. Run it before pushing. A link it can't see through gets `dead-link-ok` + a reason.
- A button either does something real (writes through a function, opens a page, downloads data) or is not there.
  Never a control that only changes the page's own memory while looking like it saved something.
- **Restricted or missing records** render `<AccessNotice title reason backHref action>` (`components/access-notice.tsx`)
  saying why (not yours, not a member, removed, waiting for review). `app/not-found.tsx` explains the usual causes.
- Sign-in links are `/auth/login?next=<where the person was>`; there is no `/login` or `/sign-in`.

## Media engagement (migrations 149-151, 154)

- Views, likes, dislikes, saves, shares and comments on `player_media` go through `public.media_engage` only
  (`lib/media-engage.ts`); counts are rebuilt from the rows (`core.media_stats_refresh`) and owners can't edit them.
  Show them with `<MediaActionsBar>`; play any upload with `<MediaPlayer>` (YouTube/Twitch/Mux embeds or a stored file).
- Guests count once per device (`deviceKey()`); everything else needs sign-in. `media_state()` gives the reason an
  item can't be shown (not_found / removed / awaiting_review / private).
- Reports (`media_reports`) reach moderators on `/dashboard/admin/media` ("Reported by the community");
  `review_media_report` keeps or removes the video. Who moderates is the `moderate_media` capability
  (`core.can_moderate_media()`), never a profile-role name.
- The clips feed (`/clips`) includes every playable type (clip, highlight, full_match, vod, tutorial, video); games come
  from the `games` table. Saved items: Media Hub "Saved" tab (`my_saved_media()`).

## One media library for everything recorded (migrations 178-180, `lib/media/library.ts`)

- **Uploads:** videos go straight from the browser to Mux (`uploadVideo()` in `lib/media/upload-video.ts` ->
  `POST /api/media/video-upload` -> a Mux direct upload, any size); images still go through `/api/media/upload` (4 MB).
- **Live clips:** `POST /api/studio/clip` cuts the last N seconds (5-120) of a recorded studio stream from Mux's active
  asset; the clip belongs to whoever clipped it. Studio "Record" keeps the file in the page until the creator saves it
  to the library or downloads it.
- **Replays:** a studio or OBS recording joins the library once as `vod` (`publishStreamReplay`, by `stream_id`); private
  streams publish `unlisted`. Tournament broadcasts are `full_match` (171). Replay lists (`/live/vods`, the hub's
  "Recent Recordings") read `player_media` and link to `/media/<id>`.
- Every Mux asset we make carries passthrough `media:<player_media id>`; the webhook calls `markMediaReady` / `markMediaFailed`.
  Until then the row is `moderation_status = 'processing'` (owner and moderators only; `media_state` says "processing").
- Reads: public+approved for everyone, unlisted+approved by link, owners their own, moderators all (179). Owners can't
  change moderation fields (`core.guard_media_moderation`). The old `stream_vods` / `stream_clips` tables hold seed data
  and nothing new is written there.

## Live counts, VOD/clip registries, phone camera (migrations 181-183)

- **Home page numbers** are `public.platform_stats()` (members not banned, games played = completed casual/friends
  matches + confirmed non-bye tournament matches, events hosted = tournaments in progress or completed), refreshed
  every minute by `<HeroStats>`. Never type a figure into the page.
- **`stream_vods` / `stream_clips`** mirror the media library: a trigger (`core.media_registry_sync`) keeps one row per
  vod/full_match and per clip/highlight (`media_id`), with status ready/processing/deleted, links and counts. Nobody
  writes them directly (182). The April demo rows are kept with `is_demo = true`, hidden. Manage and add at
  `/dashboard/media/library` (upload a file or paste a YouTube/Twitch/Kick/Mux link, for a VOD or a clip); the
  menu's "VODs and clips"; `/dashboard/recordings` redirects there.
- **Phone as a camera:** Studio "Use my phone as a camera" -> `POST /api/studio/phone {action:"create"}` (one live link per
  person, 12 h, `studio_phone_links`) -> QR code of `/studio/camera/<token>`. The phone page needs no sign-in (the
  link is the key) and may only send camera/mic to the relay room `phonecam-<token>`; the Studio watches it hidden
  (role "studio", owner only) and uses the phone's track as its camera ("Phone camera" in the Camera list), so going
  live, recording and clips are unchanged. If the phone stops, the Studio falls back to the computer's camera.

## Video storage and retention (migration 189, plan: "Video retention and archive plan" doc)

- Phase 2 (measure): `player_media.tenant_id` (core tenant; set on insert by `core.media_set_tenant`: tournament's business,
  else the owner's one business, else home), `last_played_at` (bumped by `media_played`, called with every `view`),
  `storage_tier` (hot until the archive lane exists), `pinned`. `/dashboard/media/storage` reads
  `public.media_storage_report(business | null)` (business owners/admins their own; platform admins any or all): stored minutes x
  `core.platform_config.mux_storage_usd_per_min`, less `mux_infrequent_discount` (30 days unplayed) / `mux_cold_discount` (90).
  Lengths Mux never gave are filled every 10 min (`fillMissingVideoLengths`).
- Founder decisions (2026-12-17): hot 90 days, archived 180; deletion after two notices 14 days apart; "keep archived" extends
  180 days the first time, 90 the second, then a prompt every 90 days; "Keep forever" only from the third time. Archive bucket:
  Cloudflare R2.
- Phase 3 (rules, migration 190, founder 2026-12-21): rules are rows in `core.media_retention_rules` (one per plan slug, `person`
  for people with no business, optional per-business contract rows), changed only with `retention_rule_set(plan, tenant, values,
  reason)` by platform admins on `/dashboard/admin/media-retention`; every change is logged (`core.media_retention_rule_log`) and
  the plan's feature line "N hours of MAJH-hosted video kept" follows. Allowances: Community 20 h, Club 30 h, Pro League 200 h,
  Enterprise ~667 h (more by contract), personal 20 h; clips up to 120 s don't count. `media_retention_status(business | null)` =
  allowance, used, over by, and each video's next step and date (null = your own personal videos: `/dashboard/media/storage?mine=1`).
  `media_pin` (owner/business admin) keeps a hot video; `media_keep(media, forever)` answers a deletion prompt (archived only).
  Never hardcode these numbers in pages.
- Phase 4 (archive lane, migration 191): `core.media_retention_actions()` is the one answer for what is due (every business and
  person). `/api/cron/media-archive` (hourly, `lib/media/archive.ts`) reads `media_archive_due()` and reports each step with
  `media_archive_step()` (both service role; each step checks the row's state, so reruns are safe): hot -> archiving (Mux temporary
  master access) -> archived (master streamed to R2 `archive/<id>.mp4` + poster `.jpg`, size checked, row switched to
  `source_type 'r2'`, plays via `/api/media/<id>/play` (viewer's own RLS read, then a 6 h signed R2 link; `?download=1`), Mux asset
  deleted last) -> notice_1 -> notice_2 (notifications, type `system`) -> deleted (R2 objects removed first; `media_state` says
  `deleted_after_archive`). Failures go back to hot with `archive_note` (3 tries). Runs only while `feature_running('media_archive')`
  (switchboard; off until the founder turns it on). R2 is signed by hand in `lib/storage/r2.ts` (SigV4, no SDK); keys only in Vercel
  env `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. Admins: "Check R2 keys" / "Run archive now" on the
  storage page (`/api/admin/media-storage` actions `r2_check`, `archive_now`). Owners answer notices with Keep archived / Keep forever.

## Help/FAQ and phone-first use (migration 184)

- **FAQ:** `public.help_articles` (topic, question, answer, order, published). Read at `/help` (search, topics, `/help#<slug>`
  links); edited at `/dashboard/admin/help` by holders of the `manage_help` capability (platform owners/admins by
  default). Answers are plain text: lines "1. " become steps, `[label](/path)` becomes a link; `<HelpAnswer>` never renders
  HTML. When a feature changes, change its answer too.
- **Phones and tablets:** no mobile browser can capture the screen (getDisplayMedia is missing on iOS Safari and Android
  browsers), so never show a screen-share button there (`canShareScreen()`). A game on the phone is streamed through a
  screen-broadcast app to the person's own RTMP stream (`<PhoneGameStream>`: makes the key if needed, copy server + key);
  a paper game or face goes through the Studio camera; a phone can also be the computer's camera (181).
- `/go` (the bottom bar's + button): back to your match, Play, Stream, Post, install the app, help. The manifest allows
  any orientation and has shortcuts (Find a match, Play a friend, Go live, My tournament). `useWakeLock` keeps the screen on
  while live in the Studio and in a match room; match video has "Pop out" (Picture-in-Picture) for the opponent.
- **The MAJH app (`mobile/`, see `mobile/README.md`):** Capacitor 8 shell loading majhevents.com, with the native plugin
  `ScreenBroadcast` (Android MediaProjection, iOS Broadcast Upload Extension, both into LiveKit). The website shows
  "Share my screen" only inside the app (`lib/native-screen.ts`, `<NativeScreenShare>`); the pass is
  `/api/livekit/token` with `device: "screen"` (identity `<user>#screen`, screen tracks only, same `livekit_grant`);
  match video puts it in its owner's panel and mutes its sound for the owner. CI `mobile` builds an Android debug APK
  and an iOS simulator build. Not in the stores yet: that needs the founder's Apple/Google accounts and signing keys.
  FAQ `majh-app` says so; change it when the app ships.
- **Playing while live (in our stack, no RTMP app):** while the screen is shared, the plugin keeps a Studio stream alive itself
  (`POST /api/studio/screen-heartbeat` every 30 s with its LiveKit screen pass, verified with our LiveKit secret, so the 3-minute
  sweep doesn't end the stream while the Studio page is behind the game). Android floats MAJH over the game
  (picture-in-picture: `MainActivity.onUserLeaveHint` while sharing, or "Float MAJH over my game"); in that small window the
  room and Studio render a compact view (`usePipMode()`: who's here and the latest chat; LIVE, viewers and viewer chat).
  iOS keeps the publishing app alive with background mode `audio`. The host sees viewer chat in the Studio (`<StudioChatFeed>`).

## Plans and plan requests (migrations 152-154, D-024)

- Plans are rows in `public.pricing_plans` (Community / Club / Pro League / Enterprise); never a list in code.
- A business owner/admin asks with `request_plan_change`; a platform admin decides on `/dashboard/admin/organizers`
  (`review_plan_change`, not their own request). No Stripe prices exist for the paid tiers yet, so nothing is charged.

## Broadcast desk and overlays (migration 155)

- `/dashboard/admin/broadcast` writes `public.tournament_broadcast_state` through `broadcast_control` (on/off air, scene,
  theme, refresh overlays, technical-difficulties slate, feature match, backup feature, promote backup). Every action is
  logged in `tournament_broadcast_log`.
- Overlays mount `<BroadcastStateLayer>` and follow the state live. `/overlay/tournament/<slug>/match` always shows the
  current feature match.

## Tournament match rooms and no-shows (migrations 156-159, D-038)

- Joining is `join_tournament` only (as yourself; paid entries debit the wallet and record reserved funds). Nobody marks
  themselves paid (`core.guard_participant_self_service`).
- Every pairing of a started round gets a match room when rooms are on (`tournaments.match_rooms`: auto_paid default =
  paid tournaments automatically; organizers switch it on the controller's "Match rooms and feature table" card).
  `/play/room/<id>` shows `<TournamentRoomPanel>`: ready check on the no-show clock, "I need more time"
  (extension_request ticket), score by seat through `tournament_report_result`. A confirmed result closes the room.
- No-show (`core.tournament_noshow_sweep`, pg_cron every minute): one player ready at the deadline -> 2-0 to them,
  `reported_agreement_status = 'no_show'`, plus a no_show ticket; an extension request holds it for staff; nobody ready ->
  no result, high-severity ticket. Staff overrule with an organizer report.
- Players see their open room on the player controller (`<MyTournamentRoomBanner>`, `my_tournament_rooms()`).
- Feature match + backup + "Use backup" live on the same card (`broadcast_control`).
- **Megaphone (migration 160):** announcements, round starts and re-pairings notify every active player (triggers on
  `tournament_announcements`, `tournament_rounds`, `tournament_matches`); tournament tables are in Realtime and
  `<TournamentLiveRefresh>` keeps the player and organizer controllers live. Standings come from
  `tournament_player_stats` (there is no `tournament_standings` table).
- **Joining closes at the start (161):** `join_tournament` refuses after `registration_deadline`, else `start_date`, and after
  `end_date`, whatever the status says. Short of funds -> reason `insufficient_funds`; the Join button links to
  `/dashboard/wallet?need=&return=` and never enters the player by itself.
- **Top cut (162-163):** `<TopCutCard>` on the controller: automatic size from `core.top_cut_rules` (rows by game and
  round-1 players) or the organizer's pick; `tournament_start_top_cut` seeds single elimination and marks the rest
  eliminated; `tournament_top_cut_replace` brings in the next player before the first cut round starts; elimination
  rounds advance on close; `tournament_finalize_results` places by bracket. Money on the controller is
  `tournament_payment_summary` (what was really collected; flags "paid" entries with no payment).

## Cash entries, video rooms, in-house production (migrations 164-168)

- **Offline payments (164):** an entry paid in cash/card terminal/bank transfer is recorded by the organizer with
  `tournament_record_offline_payment` (void with `tournament_void_offline_payment`); `tournament_payment_summary`
  reports `unbackedPaid` (paid entries with neither a wallet nor an offline payment).
- **LiveKit grants (165):** `/api/livekit/token` mints only what `public.livekit_grant(room)` allows: `match-<room>`
  players publish (camera, mic, game screen), tournament staff watch hidden; `majh-*` studio rooms as before.
  `components/play/match-video.tsx` is the in-room video (player controller and room page).
- **Production (166-168):** `tournament_productions` (state, Realtime), `tournament_stream_destinations` (keys captured
  to `core.stream_credentials`; list with `tournament_destinations`). Go live = `POST /api/production`
  (`lib/streaming/production.ts`): new production key, Mux live stream, LiveKit web egress of
  `/overlay/program/<t>?key=` pushed to Mux + every enabled destination. The program page follows the broadcast desk
  (feature/backup/slate) without restarting. Desk: `/dashboard/tournaments/<id>/production`; the public live page
  shows the Mux player while on air. Runs only while `tstream_feature_table` and `tstream_egress` run.
- **Broadcast history (169):** each Go live leaves a `tournament_broadcasts` row (Mux live stream, outputs, start/end);
  the Mux webhook (`video.asset.ready` -> `fileRecording`) files the replay and deletes the one-off live stream;
  `POST /api/production/recording` (`findRecording`) asks Mux directly when the webhook was missed. Replays show on
  the desk (all, with status) and the public live page (ready ones only). Writes are server-only.
- **Scenes, overlays, overview (170-171, 2026-12-14):** scenes are stored by name (`match`/`standings`/`bracket`); the
  program page and `/overlay/tournament/<slug>/scene` (one OBS source) follow them. Public tournament data for overlays and
  pages comes from `lib/tournament-public-data.ts` (standings from `tournament_player_stats`, rounds/matches; names only).
  `/overlay/tournament/<slug>/bracket` (top cut, else latest Swiss pairings). `/esports/tournaments/<slug>/overview` is
  the shareable one-page summary. Create Tournament sends top cut (`top_cut_size`: null auto / 0 none / 4/8/16), check-in,
  decklist and Swiss rounds; the automatic cut is explained from `public.top_cut_rules_for(game)`.
  A finished broadcast is published once to the media library (`player_media`, `full_match`, `tournament_broadcasts.media_id`).

## Discord bridge (migrations 172-173, founder decision 2026-12-14)

- **MAJH runs the event, Discord echoes it.** MAJH's own bot, on MAJH's own Vercel + Supabase (no new vendor). Discord gets
  copies; writes from Discord go through `public.discord_act(discord_user, action, args)` (service role), which acts as the
  linked MAJH user and calls the same functions as the website (`ticket_reply`, `ticket_claim`, `ticket_update`,
  `tournament_announce`, `tournament_check_in`, `open_tournament_ticket`, `tournament_report_result`).
- Tables: `discord_accounts` (user <-> Discord, server-written after OAuth), `discord_tournament_links` (server + channels,
  no secrets; settings via `discord_link_set`), `core.discord_secrets` (pasted webhooks; read only by `discord_webhook_for`,
  service role), `discord_outbox` (triggers on announcements, round start, tickets, ticket messages, event finished; sent by
  `lib/discord/outbox.ts`), `discord_ticket_threads`, `discord_gateway_state`. Switches `discord_mirror`, `discord_threads`.
- Worker `/api/discord/worker` (cron every 9 min, runs 10, `lib/discord/gateway.ts`): drains the outbox every 2 s and holds
  the Gateway, resuming the saved session; acts only on messages in ticket threads. Internal notes never leave MAJH.
- Interactions `/api/discord/interactions` (signed): /announce /ticket /checkin /standings /majh-link; Claim, Reply, Resolve.
  OAuth `/api/discord/oauth/start?mode=link|install`. Keys only in Vercel env: DISCORD_APPLICATION_ID, DISCORD_PUBLIC_KEY,
  DISCORD_BOT_TOKEN, DISCORD_CLIENT_SECRET (never in the repo).
- **`can_manage_tournament` never returns NULL (173).** Still write `coalesce(..., false)` in new checks.

## The Guardians (migration 192, founder decisions 2026-12-22)

- **Deterministic, no language model.** The Lion, Tigress, Unicorn and Fish are rows: `core.guardians`, `core.guardian_skills`
  (kind link/rpc/menu/case/help, authority, triggers, inputs, preview), `core.guardian_synonyms`, `core.guardian_deployments`
  (key + allowed origins + business; the site is `pk_majh_site`), `core.guardian_escalation_tiers`. Never a list in code.
- Engine: `lib/guardians/router.ts` (match: command/exact/regex/all/any, plural-s stemming, synonyms) and `lib/guardians/engine.ts`
  (flow in progress -> answer; confident >= 80 -> skill; 20-80 -> "did you mean"; else `help_search`; else one-tap case).
  `POST /api/guardians`. Skills run with the person's own session; `rpc` skills call `public.<target>` with `p_<input>` args and
  return `{ok, text, actions}`; anything that isn't read/explain shows a confirmation card whose one-time token is kept server-side.
  The service client only reads rows (`guardian_engine_rows`) and writes sessions/log (`guardian_session_*`, `guardian_log_add`).
- UI: `<GuardianDock>` in `app/layout.tsx` (hidden on /overlay, /studio/camera, /auth and in picture-in-picture). Avatars in
  `public/guardians/`: all eight Guardians are drawn by KapMedia9 (`core.guardians.art.artist`, migration 242).
  `core.guardians.art` (migration 214) holds each Guardian's `thinking` avatar (shown while it answers), full-body `poses`, `poster`
  and `artist`; files under `public/guardians/poses|posters/`. New art = files + an update to that row, never a list in code.
- **Cases and escalation:** `guardian_case_open` -> reference `MJ-YYYY-NNNNN`; ladder staff -> moderator -> tournament coordinator ->
  business manager -> platform owner (tiers with nobody in them are skipped; `core.guardian_sweep` every 5 min moves unclaimed cases
  up). Member: `/dashboard/support`; staff: `/dashboard/support/desk` (`guardian_case_desk/reply/act`). Tournament judge calls
  stay tournament tickets (`/dashboard/staff`).
- **Learning is people deciding:** `/dashboard/admin/guardians` (platform admins): unanswered questions, per-skill uses/failures/thumbs,
  trigger and synonym edits (`guardian_skill_set`, `guardian_synonym_set`, reason required, logged), and the test sentences
  (`core.guardian_corpus`) run through the live matcher on every load. Conversation text kept `guardian_retention_days` (90), then
  only counts; under-18 messages are never stored.

## Event access: the Stag's first department (migration 193)

- Built on the existing ticketing tables. Pass rules are columns on `ticket_types` (`pass_kind`, `credential_role`, `zones`,
  `valid_dates`, `reentry`, `min_age`, `waiver_required`); zones on `events.zones`. Waivers: `event_waivers` (versioned) +
  `event_waiver_signatures` (minors need a guardian); sign with `event_waiver_sign`, publish with `event_waiver_publish`.
- Who may scan / run: `core.can_scan_event` / `core.can_run_event` (business members, event creator, `event_staff` via `event_staff_set`).
- **The gate is `event_scan` only** (idempotent by `client_ref`); offline: `event_gate_manifest` (sha256 of codes, never codes) +
  `event_scan_batch`. UI: `components/ticketing/check-in-scanner.tsx` (scanner gun, camera via BarcodeDetector, ticket number;
  offline queue in localStorage). Setup: `/dashboard/ticketing/<event>/access`. Attendees: `/dashboard/tickets` (`my_event_tickets`).
- Numbers: `event_stats` (revenue only for runners). The old `check_in_ticket`, `scan_ticket_qr`, `transfer_ticket`,
  `process_ticket_refund`, `refund_ticket_order`, `get_event_stats`, `get_tenant_ticketing_summary`, `ledger_ticket_sale` are
  service-role only (they trusted the browser); API refunds go through `ticket_order_refund` (owners/admins).

## Eight Guardians and the capability registry (migrations 194-195)

- `core.guardians` now has the Stag (live), Badger, Owl, Octopus (hidden until their first skills are built). Every skill row has
  `status` (live | designed), `maturity` (1 designed .. 6 commercial) and `spec` (purpose, inputs, output, authority, rules,
  depends_on, interfaces). Designed skills are complete and switched off (`guardian_skills_designed_off`): build from the spec,
  then flip to live. Public list: `/capabilities` (`guardian_catalog()`); admin: designed specs on `/dashboard/admin/guardians`.
- The Lion's "What can I do here?" lists every enabled Guardian from the rows (no list in code).

## The virtual game store (migrations 196-200, founder request 2026-12-22)

- **A store is real records** (`public.stores`, `store_staff`, `store_rooms`, `store_furniture`, `store_resources`, `store_layouts`).
  Physical furniture (a six-foot table, `F01`) is separate from playable units (`T01`, `T02`: one player-vs-player match each, seat 1 and
  seat 2) and from stations (`A`..`P`). `store_create` builds 32 tables on 16 six-foot tables and 16 stations: defaults from
  `core.store_resource_kinds.default_count`, never limits. Kinds, furniture kinds, staff roles, product categories, official systems and
  booking/hold defaults are rows (`core.store_*`, `core.official_systems`, `core.store_setting_defaults`); a store overrides settings in
  `stores.settings`. Codes come from `core.store_code` (prefix + number, or letters).
- **Writers are the store_* functions only**; tables are read-only to browsers. Who may: `core.can_run_store` (owner/manager, business
  admin, platform admin) and `core.can_work_store` (any store team member).
- **No double booking, in the database:** `store_bookings` and `store_shifts` carry exclusion constraints on `tstzrange` (unit / person).
  Customer bookings: `store_availability` -> `store_book` (slot grid, length, days ahead, active limit from settings); staff:
  `store_booking_staff` (walk_in, event_hold, maintenance, private), `store_walk_in` (first free unit, checked in now),
  `store_booking_update` (check_in, finish, cancel, no_show). Live unit state: `core.store_unit_state` inside `store_floor`.
- **Event nights:** `store_link_tournament(t, store, kind, official_system, ref)` sets `tournaments.store_id`, `store_resource_kind`,
  `official_system`, `official_event_ref`. A BEFORE INSERT trigger on `tournament_matches` (`core.store_assign_on_pairing`) gives each
  non-bye match the next free unit (this tournament's event holds first) and writes its number into `table_number`; the row in
  `store_match_tables` (FK deferred to commit) is released when the match is confirmed or the round completes. Moves:
  `store_match_table_set`; fill gaps: `store_assign_round`; board: `store_event_board`; TV screen `/stores/<slug>/board/<t>`.
- **Official reporting:** MAJH never claims a sanctioned result. `store_tournament_export` (organisers only, sensitive) ->
  `GET /api/stores/export/<t>?format=eventlink|melee|startgg|toornament|standings|json`.
- **Retail:** `store_products` (cost visible to managers only; the public shelf is `store_catalog`), on hand = sum of `store_stock_moves`
  (`store_stock_move`: receive/return +, sale/damage -, adjust/transfer need a note), pickup holds `store_hold_place` / `store_hold_update`
  (collect writes the sale movement; payment is taken in the store's till until checkout joins the financial ledger).
- **Shifts:** `store_shift_set` (managers; the person must be on the team), `store_shift_update` (accept, decline, clock_in, clock_out,
  cancel). `core.store_sweep` (pg_cron `store-sweep`, every 10 min): lapsed holds, no-shows, finished bookings, missed shifts.
- **Pages:** public `/stores`, `/stores/<slug>` (floor, events, booking, shelf); `/dashboard/store` (create, list), `/dashboard/store/<id>?tab=`
  (desk, event, floor editor, units, shifts, retail, settings, widget); `/dashboard/my-store` (`my_store_life`: seat, bookings, holds, shifts).
- **The widget:** each store gets a Guardian deployment (`core.guardian_deployments.store_id`, key `pk_store_...`, Tigress + Stag + Lion).
  `<script src="https://majhevents.com/widget/majh-store.js" data-key data-store>` frames `/embed/store/<slug>?key&host`; the host page must be
  in the deployment's `allowed_origins` (`store_widget_set`, checked by `store_widget_boot` and by `/api/guardians` via `host`).
- Guardians (199): Stag `book_table`, `my_table`, `my_shifts`, `run_store`, `assign_staff_shift`, `assign_event_space` live; Brix the Badger
  live with `store_shelf`, `run_shop`.

## Store checkout and the books (migrations 201-202, founder 2026-12-22)

- **One business's money never touches another's books (201).** `core.fin_entries` refuses an entry whose account, category, location,
  context, department, reversed entry or transfer pair belongs to another business (`core.fin_entries_same_business`); `public.ledger_entries`
  must match its transaction's business. The old `public.ledger_*` helpers (`get_or_create_ledger_account`, `post_ledger_transaction`) point at a
  `ledger_accounts` table that doesn't exist: service role only, don't build on them. Business books are `core.fin_entries`. Player wallet money
  is `public.financial_transactions` (tenant null = the player's own); store purchases/refunds there name the selling business (constraint).
  `books_separation_audit()` (platform admins) must be all zeros.
- **Retail checkout (202):** a store sells only once it names its business (`store_set_business`, owner + business admin; fixed after the first
  order) and its tax place (`store_checkout_settings`; fixed once taxed) and switches checkout on. `store_checkout_quote` / `core.store_price`
  tax each line with `core.tax_quote` (store's tax place, the business's legal entity; D-022 warnings, never refusals for missing rates).
  `POST /api/stores/checkout` -> `store_order_place` (wallet: debited and booked in one call; card: Stripe Checkout, webhook `store_order` ->
  `store_order_card_paid`, amount must equal the order total). Refunds `POST /api/stores/orders/<id>/refund` (managers; wallet back to wallet,
  card via Stripe once, idempotency key per order) reverse every book entry and return stock. Cancel unpaid: `/api/stores/orders/<id>/cancel`.
- **Books per paid order** (idempotent `external_id = store_order:<id>:<part>`): the store's business gets 4950 sale, 2300 sales tax payable
  (it files and remits), 6450 MAJH fee (negative) on "Held by MAJH (store sales)"; MAJH Events gets 2450 held for the business and 4960 fee
  revenue on "MAJH checkout: Stripe" / "player wallets". MAJH's own stores pay no fee and book only their own sale and tax.
  Fee: `core.platform_config.store_checkout_fee_bps` (a row). Payouts: `store_payout_record` (platform admins, whole orders, never more than held).

## Lower thirds and sponsor placements (migrations 203-210, founder 2026-12-22/23)

- **Boards:** `public.overlay_boards` (one active per tournament match / play room / studio stream; any number `standalone`),
  `overlay_board_seats` (name, avatar, value, poison, commander damage, commander/deck, colour, out), `overlay_board_helpers`,
  `overlay_board_log` (every change). Game rules are rows in `core.overlay_board_formats` (starting value, seats, when a seat is
  out: `eliminate_at`, `poison_out`, `commander_damage_out`); a new game is a row. Writers: `overlay_board_open/adjust/set_seat/
  reset/configure/helper_set` only; who may is `core.overlay_board_can_write` (owner, helpers, platform admins, the match's players
  and organisers/TOs, room players, the stream's host). Public read: `overlay_board_state(id)`; boards and seats are in Realtime.
  Switch `overlay_boards`. Pages: `/dashboard/boards` (list, new), `/dashboard/boards/<id>` (controller), OBS source
  `/overlay/board/<id>` (1920x1080, transparent); entry points on the production desk (`<TournamentOverlayCard>`) and play rooms.
- **Sponsors:** `public.sponsors` (shared with rewards) + `sponsor_members` (owner/manager/analyst), `sponsor_assets` (logo | banner
  from `core.overlay_asset_kinds`; `availability` open | invited with `sponsor_asset_partners`; nothing shows until
  `review_status = 'approved'` by `sponsor_asset_review`, platform admins or `moderate_media`; editing what viewers see sends it back
  to pending). Places on an overlay are rows in `core.overlay_slots` (seat_badge, title_sponsor, corner_bug, lower_third_banner).
- **Placements:** `overlay_placements` on a board or a whole tournament (`placement_create/update`, by the board owner / tournament
  organisers; the sponsor side can pause or end its own), one active per context + slot + seat, each with a 7-character short code.
  Live = placement, asset and sponsor active, approved, inside its window (`core.placement_live`). Switch `overlay_sponsors`.
- **Tracking:** `overlay_placement_events` (air | impression | click | conversion; surface obs | web | shortlink | embed) is written
  only by `placement_track` / `placement_click` (service role) behind `POST /api/placements/track` and `/go/<code>`; viewer keys are
  server-side hashes, de-duplicated (air 30 s, impressions 30 min, clicks 10 s). Reports are `placement_report(sponsor | owner, from,
  to)`, derived from events, never incremented. Click rate = clicks on MAJH pages / impressions; short-link visits are their own number;
  other platforms' viewer counts are never added to ours. Pages: `/dashboard/sponsors`, `/dashboard/sponsors/<id>`,
  `/dashboard/admin/sponsor-review`. People are found with `overlay_find_person` (exact username or e-mail only).
- **Demo vs real (209):** `overlay_boards.environment` production | demo, set only by platform admins with a reason
  (`overlay_board_set_environment`, logged; marking demo relabels that board's earlier events). Events carry the environment
  of where they happened (`core.placement_environment`); `placement_report(..., p_include_demo)` leaves demo out unless asked.
  The "Pauper Commander demo" board is the permanent demo (founder 2026-12-23). Engagement is never money: nothing in the
  overlay tables writes `core.fin_entries`, wallets or points.
- **House sponsors (209):** `sponsors.sponsor_class` external | house (house names its `business_tenant_id`), set by platform
  admins (`sponsor_classify`). MAJH Events is a real house sponsor: promoting itself creates no sponsorship revenue and no share.
- **Streamer revenue share (209-210):** kinds are rows (`core.revenue_share_kinds`: sponsor_placement, affiliate_commission);
  policy is versioned rows (`core.revenue_share_policies`: on/off, minimum, default, effective_from, reason; never edited,
  never backdated) via `revenue_share_policy_set`; personal rates (`core.revenue_share_overrides`, never below the minimum,
  the minimum wins if it later rises) via `revenue_share_override_set`. `core.revenue_share_for(user, kind)` is the answer;
  `placement_create` LOCKS it on the placement (`share_status` locked | sharing_off | house_sponsor, `share_bps`, policy and
  override ids). Founder decision 2026-12-23: 50% minimum and default for both (sponsor placements: of sponsorship MAJH
  receives; affiliate: of the commission MAJH receives, never the sale price). A share is payable only on money actually
  received (step 4). Admin page `/dashboard/admin/revenue-shares` (`revenue_share_admin`, `sponsor_admin_list`); the
  streamer sees `my_revenue_share()` on `/dashboard/sponsors`.
- **Built since (245-251):** paid placements and payouts, the clickable layer on watch pages, conversions, free polls/predictions and sponsor
  drops. Still not built: affiliate revenue through the ledger and sponsor-funded bounties. Paid wagers on outcomes are never offered.

## Tips (migration 211, founder decisions 2026-12-23)

- **No MAJH fee at launch** (`core.platform_config.tip_platform_fee_bps` = 0, a row). By card, Stripe's real fee (from the balance
  transaction, read in the webhook) comes off; the viewer sees `tip_quote` first (exact for wallet, estimate for card). A tip is the
  player's own money: wallet to wallet, never MAJH revenue; only a platform fee, if ever switched on, is booked (`core.tip_book_fee`, 4970).
- Recipients opt in (`tip_profile_set`, 18+ from `profiles.date_of_birth`); tippers 18+. Limits are rows (`tip_min_cents`, `tip_max_cents`,
  `tip_daily_max_cents`). Messages are plain text, links stripped, 140 characters. No self-tips.
- Writers: `tip_send_wallet` (debit + credit, two append-only `financial_transactions` rows `tip_sent` / `tip_received`, status available);
  card: `tip_card_start` -> `POST /api/tips/checkout` (Stripe Checkout, metadata type `tip`) -> `tip_card_session`; webhook ->
  `tip_card_paid` (amount must match, else a critical `tip_amount_mismatch` alert) -> status `held`, nothing in the wallet ledger;
  `core.tip_release_sweep` (pg_cron `tip-release-sweep`, 10 min) writes the one completed credit after `tip_card_hold_days` (7).
  Expired session -> `tip_card_expired`; full refund or dispute -> `tip_card_reversed` (held: just reversed; released: a `reversal` row,
  wallet debited, `tip_reversal_shortfall` alert if below zero). Partial refunds are left for finance.
- Alerts: `public.overlay_alerts` (public while not hidden, Realtime), shown by `<TipAlerts>` on `/overlay/board/<id>`; the board's writers
  hide one with `overlay_alert_hide`. Pages: `/tip/<user>` (shareable), `<TipButton>` on watch pages, `/dashboard/tips` (`my_tips()`).
- Still to come in step 4: paid sponsor placements (streamer share credited only on money received) and sponsor-funded fixed bounties.
  Free predictions only; no paid bets on outcomes.

## Tips paused, Stripe walled off from prize contests (migrations 212-213, founder 2026-12-23, Stripe account review)

- Stripe's US list PROHIBITS games of skill (video, card, board game tournaments) with a monetary or material prize and entry fees
  promising a prize of value; tips on a content platform are RESTRICTED (prior approval). Wallets are funded only through Stripe.
- **Tips** (212): switches `tips_card` and `tips_wallet` are OFF (`core.tip_method_block`); every tip function refuses
  (`tips_paused` / `card_tips_paused` / `wallet_tips_paused`); people may still opt in ahead of time. Turn on only with Stripe's written approval.
- **Prize contests** (213): switch `stripe_prize_contests` is OFF. `join_tournament` registers paid entries as `payment_status = 'pending'`
  (returns `payment: 'pay_organizer'`); the organiser records the payment with `tournament_record_offline_payment`. Trigger
  `aac_refuse_stripe_prize_money` refuses any `financial_transactions` row of type entry_fee, prize, escrow_hold or escrow_release.
  App: `lib/prize-wall.ts` (`stripePrizeMoneyAllowed()` -> `prize_money_via_stripe()`) guards every Stripe Checkout, PaymentIntent and
  transfer for tournament entries, prize pools and prize payouts. Withdrawing after paying the organiser never refunds to the wallet.
- Letter to Stripe: Docs artifact "Letter to Stripe: MAJH Events platform, prizes and compliance" (2026-12-23).

## "Do it for me" workflows (migrations 215-216, founder 2026-12-26)

- **A capability can be a workflow: connected steps that reach an outcome, run by the database, no AI.** Definitions are rows:
  `core.workflows` (key, title, start step, button), `core.workflow_steps` (title shown to the person, handler, params, and `next`:
  outcome -> next step, which is how branches are written), `core.workflow_handlers` (whitelist: key -> core function
  `(run public.workflow_runs, step core.workflow_steps) -> jsonb`). A new workflow or branch is rows plus, if needed, a new handler.
- A handler returns one of: `{outcome, message, skipped?, set?}` (route on), `{need: {field, kind text|textarea|choice, label, help,
  example, pattern, error, options}}` (ask the person, only for what's missing), `{wait: {at | recheck_seconds}, message, actions}`
  (outside world: organiser, check-in opening, a top-up), `{end: succeeded|failed, message, actions}`. Handlers call the same
  functions the site calls, acting as the person (`core.workflow_advance` sets their claims).
- Runs: `public.workflow_runs` + `public.workflow_run_events` (own rows only, Realtime; written only by the engine). One active run per
  person + workflow + subject (pressing again resumes it). Calls: `workflow_start(workflow, subject, input)`, `workflow_provide(run, input)`,
  `workflow_cancel(run)`, `workflow_run(run)`, `my_workflow_run(workflow, subject)`, `workflow_catalog()` (public).
- **Without anyone watching:** `core.workflow_sweep` (pg_cron `workflow-sweep`, every minute) resumes waiting runs when due, recovers
  stalled ones, and closes runs that waited `workflow_input_expiry_days` (7) for an answer. Megaphones wake waiting runs at once: an entry's
  payment/status changing (`tournament_participants`), check-in times/start/status changing (`tournaments`). Switch `workflows`.
- First workflow `tournament_register`: load (new / already registered / left) -> open -> in-game name (when the game has a handle and the
  event uses match rooms, params) -> fee (free / pay the organiser while `stripe_prize_contests` is off / wallet) -> wallet (waits for a
  top-up) -> join (`join_tournament`) -> decklist (asks if required) -> check-in (asks; checks in now or when it opens) -> payment (waits
  for the organiser's `tournament_record_offline_payment`) -> done. UI `<DoItForMe>` (`components/workflows/do-it-for-me.tsx`) on the
  tournament page; the Tigress's `tigress.join` (`guardian_join_tournament`) starts the same run. FAQ `do-it-for-me`.
- Second workflow `store_book_table` (migrations 217-218): load -> kind (asks only if the store has more than one bookable kind)
  -> length (from `booking_slot_minutes` / `booking_max_minutes`, step params `lengths`) -> time (next free starts within the store's
  `hours` in its own time zone, `core.store_open_for`, `core.wf_store_slots`; params `days`, `options`) -> book (`store_book` on the
  first free unit; outcome `taken` goes back to time) -> done. `<DoItForMe workflow="store_book_table">` on `/stores/<slug>`.

## Marketplace steps 1-3 (migrations 219-221, founder 2026-12-26; plan: Whiteboard "Virtual game store marketplace: build plan")

- **Spreadsheet import (219):** `store_product_import(store, rows, commit, options, file)` takes rows keyed by the file's own headers
  (parsed in the browser by `lib/csv.ts`); with no category column the product type is tried (222). Header names, category words, condition words and "no variant" names are rows
  (`core.store_import_columns` aliases, best first, `*` = starts with; `core.store_import_category_aliases`;
  `core.store_import_condition_aliases`; `platform_config.store_import_blank_variants`): a new export format is rows. Preview first
  (commit false); import creates/updates by SKU (barcode if no SKU) through `store_product_set` and sets the shelf count through
  `store_stock_move` (new product = receive; recount = adjust with a note; options `quantity_mode` set|add|ignore, `default_category`,
  `update_existing`). Each row succeeds or fails alone; runs are kept in `store_import_runs` (`store_import_history`). UI `<ProductImport>`.
- **Payments into the store's own Stripe account (220):** a business's account is `core.business_payment_accounts` (Standard, one per
  business, never in a public table); opened and onboarded by `POST /api/stores/payments` (`connect` | `refresh`; only
  `core.store_can_connect`: a store owner who is a business admin, or a platform admin). `store_order_card_target` decides each card
  order's route: `direct` (another business, active account, switch `store_direct_payments`) or `platform` (MAJH's own stores and the
  rest, as in 202). Direct = Checkout session created ON the store's account with MAJH's fee as `application_fee_amount`; the store is
  the merchant of record. Paid via `store_order_card_paid_connected` (refuses any other account), from `/api/stripe/connect-webhook`
  (needs `STRIPE_CONNECT_WEBHOOK_SECRET`, events on connected accounts) or the buyer's return `/api/stores/checkout/return`, whichever
  comes first. Books: the store's own "Stripe: own account" gets sale, tax payable and the fee; MAJH books only 4960 on "MAJH: Stripe
  Connect fees"; nothing held, never in payouts. Refunds go back on the store's account with the fee (`refund_application_fee`).
  UI `<StorePayments>`; `store_money().direct_cents`.
- **Point-of-sale sync groundwork (221):** providers are rows (`core.store_integration_providers`: shopify, square); a store's
  connection `store_integrations` (status requested until live), tokens only in `core.store_integration_credentials`, product links
  `store_product_links`, every sync in `store_sync_log`. Switches `store_sync_shopify` / `store_sync_square` are OFF until MAJH's own
  Shopify/Square apps exist. `store_integration_request` ("we use this"), `store_integration_withdraw`, `store_integration_requests()`
  (platform admins: who to bring on first). UI `<StoreSync>`.
- Cross-store shopping (step 4) will be saved carts per store with separate checkouts under one "your carts" view (founder,
  2026-12-26, "like Uber Eats"): each store keeps its own direct charge.

## Stripe closed, card payments switched off (migration 223, founder 2026-12-27)

- Stripe closed MAJH's whole account on 2026-12-26; it holds the balance for refunds and disputes until 2027-04-22. Switch
  `stripe_payments` is OFF (`public.card_payments_running()`), and `store_direct_payments` with it.
- Server: every Stripe charge, Connect onboarding and Stripe payout path calls `cardPaymentsAllowed()` (`lib/card-payments.ts`) first
  and returns `CARD_PAUSED_MESSAGE`: wallet top-ups, tracked checkouts, API ticket purchase, Car Bar bookings/rentals, shop orders,
  subscriptions, Connect links, store card orders, store Connect, tip checkout, admin payouts. Refunds and the billing portal are NOT guarded.
- Withdrawals: `/api/wallet/withdraw` sends every request to finance (method `bank`); `/api/admin/withdrawals/approve` needs the
  reference of the payment finance made outside Stripe. Browser: `useCardPayments()` (`lib/use-card-payments.ts`) hides card buttons
  and shows the paused notice (Add funds dialogs, storefront, store Retail card).
- A new provider gets its OWN switch and code path; don't switch `stripe_payments` back on to mean "cards work again".

## Organiser payment links (migration 224, founder 2026-12-27)

- Entry fees go straight to the organiser; MAJH never holds them. Methods are rows in `core.payment_link_kinds` (square, cashapp,
  zelle, bank_transfer, in_person, other_link; paypal and venmo OFF with the reason: PayPal's acceptable use policy). A link kind checks
  https + its hosts (`core.pay_link_valid`). Organisers/TOs: `tournament_pay_link_set` / `tournament_pay_link_remove`.
- `tournament_pay_options(t)` (public): links to everyone, handles and venue notes only to entrants and the organiser side.
- Player: `tournament_payment_claim(t, kind, reference)` ("I've paid", one open claim, notifies organiser + TOs),
  `tournament_payment_claim_withdraw`. Organiser: `tournament_payment_claims_list`, `tournament_payment_claim_decide(claim, confirm, reason)`:
  confirm calls `tournament_record_offline_payment` (kind's `offline_method`), reject needs a reason the player sees. Claims wake the
  registration workflow (`core.wf_wake_on_claim`); `wf_reg_payment` names the methods and points to `#pay`.
- UI: `components/tournaments/pay-organizer.tsx`: `<PayOrganizer>` on the tournament page, `<PayLinksCard>` on the controller money card.
  FAQ `pay-the-organiser`.

## Square checkout for MAJH's own stores (migrations 225-227, founder 2026-12-27)

- MAJH's Square account (Vercel env only: SQUARE_ENVIRONMENT, SQUARE_APPLICATION_ID, SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID) takes card
  orders at stores sold by MAJH Events, never other businesses'. `public.store_card_provider(store)` -> 'square' | 'stripe' | null (maps
  `stores.tenant_id`, a platform business, through `core.tenants.platform_tenant_id`; 226). Switch `square_checkout` (on).
- `lib/square.ts` (plain HTTPS, Square-Version pinned): payment link per order (idempotency `so_<order>`, tax as its own line), paid only when
  Square's payment is COMPLETED for exactly the total (`store_order_square_paid`, service role; a mismatch raises a critical
  `square_amount_mismatch` financial alert, 227). Buyer returns via `/api/stores/checkout/square-return`; `/api/cron/square-orders` (5 min)
  confirms the rest. Refunds once per order through Square (`sr_<order>`, `store_order_square_refunded`). Books: "MAJH checkout: Square".
- Admin check (no keys returned): `GET /api/admin/square-check`.

## Digital downloads (migration 228, founder 2026-12-27)

- `store_products.delivery` pickup | digital; a digital product has a file in MAJH's private R2 bucket (`digital/<store>/<product>/...`,
  `digital_file_key/name/bytes/type`), no stock, and is buyable only with a file (`core.store_price`, `store_catalog` available 20/0).
  Category `digital`, tax category `digital_goods` (rows). Settle takes no stock for digital items; an all-digital order goes straight to
  `collected`; refunds return stock only for pickup items.
- Managers upload: `POST /api/stores/products/<id>/file` start (`store_product_file_begin` -> signed PUT link, `r2SignedPutUrl`) / finish
  (size checked in R2 -> `store_product_file_set`, old file deleted). Bucket CORS for browser PUTs: `POST /api/admin/storage-cors` (owners).
- Buyers: `my_digital_items()` (`<MyDownloads>` on /dashboard/my-store); `GET /api/stores/downloads/<order item>` -> `store_digital_download`
  (buyer, paid/collected, under `store_digital_download_limit`, logged in `store_digital_downloads`) -> signed link for `store_digital_link_minutes`.
  Limits are `core.platform_config` rows. FAQ `store-digital-downloads`.

## Payment provider layer (migration 229, founder 2026-12-27)

- Which provider handles which payment is rows: `core.payment_providers` (square live, organiser_direct live, majh_finance live, stripe paused,
  xsolla and payment_labs evaluating; `holds_money`, `switch_key`), `core.payment_purposes` (store_checkout, ticket_sale, entry_fee, wallet_topup,
  subscription, prize_payout, organiser_payout, withdrawal), `core.payment_routes` (purpose -> provider, priority, scope majh_only | any_business).
  `public.payment_provider_for(purpose, core business)` is the one answer; a provider runs only while its row is `live` AND its switch runs
  (`core.payment_provider_running`). `store_card_provider` asks it. Overview for platform admins: `payment_providers_overview()`,
  page `/dashboard/admin/payments` (also "Check Square keys" and "Allow uploads" for R2 CORS).
- App: `lib/payments/providers.ts` (`paymentProviderFor`), `lib/payments/store-checkout.ts` (`STORE_ADAPTERS` square + stripe:
  startCheckout / refund; `refundAdapterFor(charge_route)`; Stripe refunds still work while it is paused). A new provider = its rows, its
  switch, an adapter. Never pick a provider in code.

## Usage meter and "Record this match" (migration 230, founder 2026-12-27)

- LiveKit Cloud webhook `POST /api/livekit/webhook` (signed, `WebhookReceiver`) -> `public.livekit_usage_record` (service role, idempotent on
  the event id): sessions per participant (`core.livekit_sessions`, recorder bots `EG_*` excluded), recordings (`core.livekit_egress`).
  Minutes are derived (`core.livekit_usage_month`), limits are rows (`livekit_free_connection_minutes` 5000, `livekit_free_egress_minutes` 60,
  `livekit_usage_warn_pct` 80); platform admins are notified once a month per meter at the warning and at the limit (`core.usage_alerts`).
  Page `/dashboard/admin/media-usage` (`media_usage_report()`). The founder sets the webhook URL in LiveKit Cloud once.
- `<MatchRecorder>` (`components/play/match-recorder.tsx`) in match/friends room video for players: draws the room's panels onto a
  1280x720 canvas (worker-timed, keeps going behind other tabs), mixes all audio (Web Audio), records with MediaRecorder (`RECORDER_OPTIONS`,
  90 min cap), announces itself to the room every 10 s (data topic `majh-rec`; others see "X is recording"), then Save to library
  (`uploadVideo`, `full_match`, private by default) / Download / Discard. No LiveKit recording minutes, no server. FAQ `record-a-match`.
- Next (founder 2026-12-27): MAJH Recorder (own Chromium + ffmpeg worker pulling jobs from the database; extra route, never a dependency;
  no OBS fallbacks: MAJH viewers watch in-app, external copies resume when a recorder is online), replays from R2, self-hosted LiveKit when the
  meter nears the free limit.

## Saved carts (migration 231, founder 2026-12-26 "like Uber Eats")

- One cart per person per store (`store_carts`, `store_cart_items`; functions only): `store_cart_save(store, [{product, qty}])` replaces it
  (empty list removes it), `store_cart(store)`, `my_carts()` (all stores, prices, buyable, subtotal; tax added at checkout), `my_cart_count()`.
  Each store still checks out on its own (its own provider and order). Paying (`store_orders` status -> paid/collected) removes what was
  bought from that store's cart (`core.store_cart_clear_on_paid`). Prices, stock and tax are always read fresh at checkout.
- App: `lib/use-saved-cart.ts` (`useSavedCart`, used by the storefront `Shelf`; fires `majh:cart`), `<CartButton>` in the header,
  `/dashboard/carts` (`<YourCarts>`), store shelf anchor `#shop`. FAQ `saved-carts`.

## One click, one order (migrations 232-233, founder's live test 2026-12-28)

- `store_order_place` takes a per-buyer advisory lock and returns the buyer's existing order (`reused: true`) instead of making a new one
  when the same store, method and exact items match: card = an open pending order (same checkout page again); wallet = one paid within
  `store_order_duplicate_seconds` (a row, 10). The storefront also ignores a second press (`paying` ref; reset on Back via `pageshow`).
- 233 is a correction made with an exact one-line replace of the function text (checked to change exactly one occurrence).

## Square processing fees in the books (migration 234, founder 2026-12-28)

- The fee is what Square reports (`processing_fee` on the payment; on a refund, any fee Square returns, negative), read in `confirmSquareOrder`
  and by the 5-minute sweep (`sweepSquareFees`, `store_orders_square_fees_due`) until it appears; never estimated. Booked once by
  `store_order_processor_fee` (service role) on MAJH's "MAJH checkout: Square", category 6460 "Opex — Card processing fees", external_id
  `store_fee:<order>:payment|refund`, which `store_order_unbook` does not reverse. Columns `processor_fee_cents`, `processor_refund_fee_cents`.

## Sold is not delivered (migration 235, founder 2026-12-28)

- A paid order is a promise owed until handed over (pickup) or downloaded (digital). Stock leaves the shelf count only at handover:
  the 'sale' stock move is written by `store_order_collect`, not at payment. `core.store_held` = holds + checkout + paid-not-handed-over,
  so available = on the shelf - committed everywhere (catalog, checkout, carts, holds); a recount counts items set aside. A refund returns
  stock only if `collected_at` is set. Checkout takes a lock per product (no two buyers take the last unit); settle flags `oversold`.
- Digital: `store_products.edition_size` (null = unlimited) via `store_product_edition_set` (managers, never below sold + checkout);
  `core.store_digital_sold` / `core.store_digital_left` count every sale, downloaded or not. Team view `core.store_product_stock` inside
  `store_inventory().products[].stock` (on_shelf, held_for_pickup, in_checkout, owed, delivered, available | sold, owed, delivered, left).

## MAJH Recorder (migrations 236-238, founder 2026-12-27/28)

- MAJH's own capture worker (`recorder/`: `worker.mjs`, Dockerfile, compose; Node 22, Chromium, ffmpeg, Xvfb, PulseAudio, no npm packages) on any
  computer. **An extra route, never a dependency:** `startProduction` calls `recorder_broadcast_start` first; only while `recorder_online()`
  (a non-revoked worker checked in within `recorder_online_seconds`, switch `majh_recorder` on) does a broadcast go through it, else LiveKit
  egress as before. A broadcast whose recorder goes quiet (`recorder_stale_seconds`) goes back to the queue (`core.recorder_sweep`, pg_cron
  `recorder-sweep`) and resumes on the next recorder; its replay then covers the time from the restart.
- Queue: `public.recorder_jobs` (broadcast | page_record; `media_id` fixed up front, file `archive/<media_id>.mp4` + `.jpg`), workers
  `core.recorder_workers` (token = `mrec_` + 48 hex, only its sha256 stored; `recorder_worker_create` shows it once, `recorder_worker_revoke`).
  Worker calls (service role, through the app): `recorder_claim`, `recorder_heartbeat` (state live -> production live; returns stop),
  `recorder_finish` (a recording becomes a `player_media` row: source_type `r2`, tier hot, `/api/media/<id>/play`; broadcasts public
  full_match tied to `tournament_broadcasts`, page recordings private), `recorder_job_check`. People: `recorder_page_record` (platform
  admins, a path on the site), `recorder_job_stop`, `recorder_broadcast_stop` (service), `recorder_overview`. No browser access to the tables.
- App routes (Bearer token, `lib/recorder/server.ts`): `/api/recorder/claim` (adds the program-page pass via `production_key_issue` and the
  destinations via `production_outputs`), `/heartbeat`, `/sign` (presigned R2 links for this job only: HLS `live/<job>/*`, multipart
  recording, poster; `r2Presign`, `r2Multipart*`), `/finish` (checks the size in R2 before filing; deletes `live/<job>/`). In-app live video:
  `/api/live/recorder/<job>/index.m3u8` (public while the job runs; segment lines become 10-minute signed R2 links), played with MuxPlayer
  `src` in `<ProductionPlayer>`. Play/poster routes accept hot `r2:` media; the archive sweep archives an `r2:` video without copying.
- Worker: kiosk Chromium on the virtual screen, ffmpeg tee (MPEG-TS recording pieces, HLS 2 s, RTMP per destination with onfail=ignore,
  `-flags +global_header` + `repeat-headers=1`), restarts Chromium/ffmpeg, joins pieces into a faststart MP4, poster frame, 64 MB multipart
  upload. SIGTERM: a page recording is saved; a broadcast is left for the queue. Settings in `.env` (`RECORDER_WIDTH/HEIGHT/FPS/VIDEO_KBPS`).
  Admin page `/dashboard/admin/recorder` (add/revoke, setup steps, test "Record a page", jobs). FAQ `majh-recorder`.

## Pathways and the page directory (migration 239, founder 2026-12-29)

- **Archive, never delete.** A page, capability or tool is never removed for looking unused: a pass-through page may be the only way into a
  whole section. Real pathways first, then measure use. Archived pages stay listed (in their section's archive) and open.
- Which pages exist comes from the code: `scripts/site-map.py` writes `lib/site-map.generated.json` (path, title, who links to it, reach:
  reachable | single_path | orphan | entry). CI runs `site-map.py --check`: a new page means re-running the script and committing the JSON.
- Rows add the human parts: `public.site_sections` (each owned by a Guardian; audience public | admin) and `public.site_pages` (title,
  description, section, status live | archived, archive note). Read `site_directory_meta()`; write only `site_page_set` (platform admins,
  reason required, logged in `core.site_page_log`). A page without a row gets its section from `lib/site-directory.ts` (path rules).
- Ways in for everyone: `/explore` ("Everything on MAJH", search, sections with their Guardian), the header "Explore" menu, the footer,
  the dashboard sidebar. Admin: `/dashboard/admin/pathways` (pages with one way in or none found, edit/archive).

## Guardians on the page and the monthly spotlight (migration 240, founder 2026-12-29)

- **Art (all by KapMedia9; Solen the Owl added in 242):** Cael the Stag, Brix the Badger, Nexo the Octopus and Solen the Owl have five poses each (welcome, thinking, trophy, arms_folded, strength); the
  Unicorn adds welcome/trophy and a poster; the Fish a poster. Files in `public/guardians/poses|posters/`, paths in `core.guardians.art`;
  `core.guardian_pose(guardian, pose)` falls back to `full`, then the avatar.
- **Cameos:** `public.guardian_cameos` rows (path, or prefix ending `*`; Guardian + pose; entrance walk_left | walk_right | rise | peek; one
  line; optional companion who walks in to join; one action: a Guardian skill or a link; audience; feature_key = only while it runs).
  `guardian_cameo_for(path)` picks the most specific row. `<GuardianCameo>` (root layout) walks it in, folds to a portrait after 20 s,
  X hides it until its words change (`version`). A skill action fires the window event `majh:guardian` {skill, label}, which
  `<GuardianDock>` answers. Writers: `guardian_cameo_set` (platform admins, reason, logged).
- **Spotlight:** themes are rows (`public.spotlight_themes`, months int[]; `spotlight_schedule` dated overrides), "Did you know" cards with
  articles in `public.feature_spotlights` (feature_key: shown only while running). `spotlight_now()` (theme, its cards, two from elsewhere
  rotating daily, the week's article by ISO week); `spotlight_articles()`, `spotlight_article(key)`; `spotlight_track(key, view|click|read,
  viewer)` = one row per viewer per day (`core.spotlight_events`), never counters. Admin `spotlight_report`, `spotlight_set`,
  `spotlight_theme_set`, `spotlight_schedule_set` (reason, logged; switching off hides, nothing deleted). Front page `<FeatureSpotlight>`,
  `/spotlight`, `/spotlight/<key>`, admin `/dashboard/admin/spotlight`. A spotlight's words must stay true: change them when the feature changes.

## Streamer monetization: qualify, then 50% (migrations 243-244, founder 2026-12-30)

- **Shares:** MAJH-sold placements 50% (`sponsor_placement`, the floor; above it only by personal contract); sponsors a streamer brought
  85% (`self_sourced_sponsor`): the relationship is written on the sponsor (`sourced_by`, `sourced_until`, default
  `platform_config.sponsor_relationship_months` = 12) by platform admins with `sponsor_relationship_set`; `placement_create` picks the kind.
  Growth earns priority, features and promotion, never a higher percentage.
- **Threshold:** versioned rows `core.streamer_qualification_policies` (never edited; `streamer_qualification_policy_set`, admins, reason):
  30 days on MAJH, 8+ studio streams of 45+ minutes, 12+ hours, 15 verified average concurrent viewers (a device watching 5+ minutes; the
  streamer's own viewing and other platforms never count), 1 brand-safe replay, no upheld report. `streamer_qualification(user)` (self or
  admins). NOT enforced during the pilot; once enforced, `placement_create` refuses MAJH-sold placements on an unqualified streamer's board
  (`not_qualified`). OBS streams count from migration 246 (`obs_broadcasts`).
- **Minimum sale prices:** `core.placement_price_minimums` (streamer_month $100, event_night $50, network_package $250; `placement_price_minimum_set`).
  Paid placement orders (245) charge at least these.
- **Related-party sponsors:** `sponsor_class` external | house | related_party (the founder paying his own company). Related parties pay real
  shares; keep them out of traction figures and the "two outside sponsors paying again" test.
- **Founding Streamer bonus:** terms in `core.founding_bonus_terms` ($25 once, first 10 to qualify, $250 budget, 90 days), switch
  `founding_streamer_bonus` OFF until the budget is set aside. Paid by `core.founding_bonus_sweep` (250) once switched on.
- UI: `<MyQualification>` and three share cards on `/dashboard/sponsors`; `<MonetizationPolicyAdmin>` plus related-party and "Brought by…"
  on `/dashboard/admin/revenue-shares`.

## Paid sponsor placements, streamer payouts, OBS record (migrations 245-248, founder 2026-12-30)

- **Orders:** `public.placement_orders` (number `SP-YYYY-#####`; scope streamer_month | event_night | network_package; price >= `core.placement_price_minimums`)
  and `placement_order_lines` (one per streamer; share kind/bps/policy LOCKED at order time: 50% MAJH-sold, 85% self-sourced). Functions only:
  `placement_order_quote` (suggested = verified viewer-hours x `placement_rate_cents_per_viewer_hour`), `placement_order_create` (sponsor
  owner/manager or admin; house sponsors refused; related_party only while switch `pilot_sponsorship` runs), `placement_order_cancel`.
  Switch `paid_placements`. Event nights go to the organiser; a MAJH Events tournament owes no share.
- **Payment:** provider is `sponsorship_payment_provider()` (rows: Square first, MAJH finance second). Card: `POST /api/placements/orders`
  -> `createSponsorshipPaymentLink` (`sp_<order>`) -> `/api/placements/orders/square-return` / the 5-minute Square sweep ->
  `placement_order_square_paid` (exact price, else critical `square_amount_mismatch`). Bank/check/cash: `placement_order_record_payment`
  (platform admins, exact price, reference). Books on MAJH Events: 4980 sponsorship revenue, or 3050 owner contributions for a related party;
  Square fee 6460 (`placement_order_processor_fee`).
- **Delivery:** the streamer places a paid line with `placement_order_place(line, asset, slot, board)` (overwrites the placement's share with
  the line's locked share). `core.placement_order_sweep` (pg_cron `placement-order-sweep`, 10 min): expire unpaid (`placement_order_pay_days`),
  start, settle at the end (`core.placement_order_settle`: production impressions only; zero -> one free extension
  `placement_makegood_extensions`, then needs_review; packages split by impressions with `package_regulars_reserve_bps` for regulars), and
  credit shares after `creator_earnings_hold_days` (`core.creator_earning_credit`: wallet + `financial_transactions` type `creator_earning`
  + 5980 cost of revenue). Admins: `placement_order_settle_now` (reason).
- **Refunds:** `POST /api/admin/placement-orders` -> `placement_order_refund` (refused once any share reached a wallet); Square refunds once
  (`spr_<order>`, retry allowed while refunding, 248) -> `placement_order_square_refunded`; others need the reference. Books reversed, pending
  shares reversed, placements ended.
- **Pages:** sponsor "Buy placements" on `/dashboard/sponsors/<id>#orders`; streamer `<MyPlacementOrders>` on `/dashboard/sponsors#orders` /
  `#earnings`; admin `/dashboard/admin/placement-orders`. FAQ `paid-sponsorships`.
- **Pilot sponsor:** "MAJH Founder (pilot sponsor)" (`majh-founder-pilot`, related_party, founder owner) exists; it can't order until
  `pilot_sponsorship` is switched on. Counsel (publisher rights, disclosure) is deferred until MAJH has one.
- **OBS record (246):** `public.obs_broadcasts`, one row per time Mux reports a `user_streams` row live (trigger `core.obs_broadcast_follow`,
  closed when it leaves live; open ones count at most 12 h); `my_obs_broadcasts()`. `core.streamer_qualification_measure` counts studio
  and OBS broadcasts (OBS viewers = obs-kind `stream_view_sessions` started inside the broadcast).

## Sponsors on view, rate card, bonus payout, interactive overlays (migrations 249-251, founder 2026-12-31)

- **Disclosure:** every placement from a sponsor that isn't MAJH promoting itself carries `core.placement_disclosure(p)`: "Paid partnership"
  when it came from a paid order, "Sponsor" otherwise (rows `placement_disclosure_paid` / `placement_disclosure_sponsor`). Lower thirds,
  drops, the program overlay, watch and event pages all show it. `core.board_live_placements` returns it (`disclosure`).
- **Sponsors where MAJH can count them:** paid orders settle on web impressions, so sponsors must appear on MAJH pages. `public.watch_sponsors(kind, id)`
  (the streamer's active boards, `core.watch_boards`) -> `<StreamSponsors>` on `/watch/<id>` and `/watch/live/<id>`; `tournament_live_placements(t)`
  -> `<TournamentSponsors>` on the tournament page and `<ProgramSponsors>` on `/overlay/program/<t>`. Cards link `/go/<code>?from=web`
  (`placement_click_from`, surface web); `/go` adds `majh_ref=<code>` to the sponsor's link.
- **Conversions:** a sponsor's server posts `POST /api/placements/conversion` (Bearer `mconv_...`, only its sha256 in `core.sponsor_conversion_keys`;
  `sponsor_conversion_key_new`, `sponsor_conversion_status`) -> `placement_conversion_record` (once per order_ref, within
  `placement_conversion_window_days`). Reporting only, never money. UI `<ConversionTracking>` on the sponsor page.
- **Rate card:** `public.sponsorship_rate_card()` (anon) from the same rows as orders + the network's real 30 days; public page `/sponsorship`
  (footer "Sponsor on MAJH", `/sponsors`, `/dashboard/sponsors`).
- **Founding Streamer bonus payout (250):** `core.founding_bonus_sweep` (pg_cron `founding-bonus-sweep`, 10 min), only while `founding_streamer_bonus`
  runs: records the start as a new terms row, pays `amount_cents` once to qualifying streamers (first come) until `max_streamers` / budget /
  `days_after_start`; wallet + `financial_transactions` type `creator_bonus` + 6470 marketing cost. `core.founding_bonus_awards`;
  `founding_bonus_terms()` (spots_left, mine), `founding_bonus_admin()`.
- **Interactive overlays (251, switch `overlay_interactive`), free only:** `overlay_polls` (poll | prediction, 2-6 answers, one open per board) +
  `overlay_poll_votes` (private; one per signed-in viewer; predictions lock), `overlay_drops` (a live placement spotlighted 30 s-15 min, one per board).
  Writers: `overlay_poll_open` / `overlay_poll_vote` / `overlay_poll_close(poll, close|resolve|cancel)` / `overlay_drop_launch` / `overlay_drop_end`
  (board writers via `core.overlay_board_can_write`). Reads `board_interactive(board)`, `watch_interactive(kind, id)`; Realtime on polls and drops;
  `core.overlay_interactive_sweep` (cron every minute). UI `components/overlay/interactive.tsx`: `<OverlayInteractive>` (OBS), `<InteractiveControls>`
  (board controller), `<StreamSponsors>`. FAQ `polls-and-drops`. Sponsor-funded bounties are NOT built: a cash prize on a game's result touches the
  prize rules (REWARDS-001, W-9 tiers, the prize wall of 213) and waits for counsel.

## Prediction history, stores on their own Square accounts (migrations 252-255, founder 2026-12-31)

- **Prediction history (252):** `prediction_history(owner)` (settled predictions on production boards, how many predicted / called it, best predictors
  with 3+ settled), `watch_predictions(kind, id)`, `my_predictions()` (record, streaks). UI `components/overlay/predictions.tsx`: `<StreamPredictions>`
  on watch pages, `/dashboard/predictions` (sidebar "Predictions"). A record only: never money or points.
- **Square connect (253-255), switch `square_connect` OFF until the founder's live test:** a store of another business connects its own Square account to
  MAJH's Square app; card orders are charged with ITS token on ITS location and Square takes MAJH's fee (`app_fee_money` = `store_orders.fee_cents`).
  The store is the merchant of record; nothing is held. Vercel env: `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET`, `SQUARE_WEBHOOK_SIGNATURE_KEY`.
  Redirect URL `https://majhevents.com/api/square/oauth/callback`; webhook `https://majhevents.com/api/square/webhook` (constants in `lib/square-connect.ts`).
- Flow: `/api/square/oauth/start?store=` -> `square_connect_start` (one-time state, hash only, 15 min; scopes from `platform_config.square_oauth_scopes`) ->
  Square -> `/api/square/oauth/callback` -> `square_connect_complete` (service role; scopes saved are Square's own `token/status` answer; the store's
  card location from merchant main location). Tokens only in `core.store_integration_credentials`; refreshed by the 5-minute Square sweep
  (`square_connections_due` / `square_tokens_saved`). Disconnect: `/api/stores/square/disconnect` (`square_connect_disconnect` + revoke in Square);
  webhook `oauth.authorization.revoked` -> `square_revoked`; `payment.updated` -> confirm the order at once.
- Checkout: `store_card_provider` answers `square_connect` when the switch runs and `core.store_square_ready(store)` (connected, location, fee
  permission). Adapter `square_connect` in `lib/payments/store-checkout.ts` (`store_order_square_connect_target`, idempotency `sc_<order>`);
  confirmation `confirmConnectOrder` (return page, webhook, sweep) -> `store_order_square_paid` (either route). Books (settle): the store's
  "Square: own account" gets sale, tax payable and the fee; MAJH books its fee on "MAJH: Square app fees" (4960). Refunds `scr_<order>` with the
  fee returned (`app_fee_money` on the refund). UI `<StoreSquarePayments>` (store Retail tab, `#square`). FAQ `store-square`.
- **Etsy listing downloads (256-257):** the import reads Etsy's file as it comes (TITLE, DESCRIPTION, PRICE, CURRENCY_CODE, QUANTITY, IMAGE1,
  SKU). A row with no SKU or barcode gets `platform_config.store_import_generated_sku_prefix` + 10 hex of md5(lower(name)): stable, so a
  re-import updates the same product (option `generate_sku` false turns it off; same name twice = a problem row). A `currency` column must equal
  `store_import_currency` (USD). Etsy's API is not used: new Etsy apps only reach their owner's shop, and a multi-seller app needs Commercial Access.

## Memberships and the member card (migrations 258-259, founder 2027-01-01, step 1 of the revised integration order)

- **One member number per person** (`core.member_numbers`, `core.member_number(user)`: prefix `platform_config.membership_number_prefix` + 8 characters
  without look-alikes). It is the join key for connecting a till sale, a booking and a tournament entry to one person: imports and connections attach to it.
- **Programs are rows:** `public.membership_programs` (one business each; scope `network` = honoured at every venue, platform admins only, or `business`;
  currency; tax place), `membership_tiers` (rank, kind free | paid, colour), `membership_tier_prices` (one active per tier + period month | year; a change is
  a new row, the old kept), `core.membership_benefit_kinds` (tournament_entry_discount, free_flagship_entries, priority_registration, store_discount,
  event_ticket_discount, table_booking_discount, member_only_events: a new benefit is a row) + `membership_tier_benefits`. MAJH's network program `majh`
  has General (free) and Bronze/Silver/Gold/Platinum with NO prices or benefits until the founder sets them (a paid tier is on sale only with a price).
- **The one answer for benefits:** `core.member_benefit(user, kind, business)` (network programs count everywhere, a business's own only there;
  grace days `membership_grace_days`). Tournament entry, store prices and bookings are NOT yet wired to it (next slice).
- **Writers (functions only, no table policies):** `membership_join_free`, `membership_cancel` (paid: at period end; free: now), `membership_resume`,
  `membership_record_payment(user, tier, period, method cash|card_terminal|bank_transfer, total, reference)` (program staff; total must equal
  `membership_quote`, taxed with `core.tax_quote` at the program's place, tax category `membership`, D-022), `membership_grant` (given, reason),
  `membership_program_set / membership_tier_set / membership_price_set / membership_benefit_set` (reason, `core.membership_admin_log`).
  Staff = `core.membership_can_run(program)`: the program business's owners/admins, or platform admins. Reads: `membership_catalog` (anon),
  `my_membership`, `membership_find_member` (member number, exact username or e-mail), `membership_admin`, `my_member_benefit`.
- **Books:** a payment posts to the program business's "Memberships: cash / card terminal / bank transfers" (in the program's currency; "(BBD)" accounts
  for BBD, 259) on 2410 Unearned membership revenue (+ 2300 tax); `core.membership_recognize` moves it to 4990 day by day (external ids
  `member_payment:<id>:earned:<cumulative>:...`). `core.membership_sweep` (pg_cron `membership-sweep`, hourly at :17) ends cancelled/lapsed memberships and
  recognises revenue. Card and wallet checkout for memberships are the next slice. Nothing touches points or rewards tables.
- **Pages:** `/membership` (catalog, join free), `/dashboard/membership` (member card with QR, history), `/dashboard/membership/admin` (tiers, prices,
  benefits, tax place, counter desk, members, payments). `components/membership/membership.tsx`. FAQ `membership`. Switch `memberships`.
- **Benefits at checkout (260):** a business's own program applies at that business; a network program applies at its owner (MAJH Events) and at
  businesses that opt in (`public.membership_honours`, `membership_honour_set(business, program, on, reason)` by that business's owners/admins,
  `membership_honours_for(business)`; `core.membership_honoured`), because the discount comes out of the seller's price. `core.store_price` takes
  `store_discount` off each unit (`store_order_items.list_unit_price_cents`, `member_discount_pct`; quote returns `member_discount_cents/pct`);
  `join_tournament` charges `core.entry_due(user, t)` (fee less `tournament_entry_discount`), kept on `tournament_participants.entry_due_cents` /
  `member_discount_cents` and used by payment claims, `tournament_pay_options.your_due_cents` and `wf_reg_payment`. Free flagship entries are not applied yet.
- **Online checkout (261-262):** purpose `membership` in the payment rows (Square for MAJH Events' own programs, majh_only; majh_finance = at the
  counter). `core.membership_online_provider(program)` (active, USD, provider square) -> catalog `online_checkout`. `membership_checkout_start(tier,
  period)` (member; reuses an open checkout) -> `POST /api/membership/checkout` -> `createMembershipPaymentLink` (`mc_<checkout>`, tax as its own
  line) -> `membership_checkout_square_link`; paid by `/api/membership/checkout/square-return` or the 5-minute Square sweep
  (`sweepMembershipCheckouts`, `membership_checkouts_open`) -> `membership_checkout_square_paid` (exact total, else critical `square_amount_mismatch`)
  -> `core.membership_apply` (the shared sale logic: renew from the end or start today; books on "MAJH checkout: Square"); fee
  `membership_checkout_processor_fee` (6460). Unpaid checkouts expire after 2 days (`membership_sweep`). Refunds through finance for now.

## Bring your data: customers, sales, books out (migration 263, founder 2027-01-01, step 2 of the revised integration order)

- **File first, never take over.** A business keeps its till, shop and books; MAJH reads their exports. Header names are rows
  (`core.intake_columns`, kind customers | sales, aliases best first): a new export format is rows. `intake_max_rows` (10000) is a row.
- **Customers:** `customer_import(business, rows, commit, {source}, file)` -> `public.business_customers` (one per business + source + external id,
  else matched by e-mail, then phone). Preview first (commit false). Runs in `public.intake_runs`.
- **Members only by consent:** `public.business_customer_links` (suggested | accepted | declined). A member number in the file links at once; a
  matching confirmed e-mail/phone is only *suggested* and the member is notified once per business (`/dashboard/membership#businesses`,
  `my_business_links`, `business_link_decide`). The business sees member numbers and honoured tiers only for accepted links.
- **Sales:** `sales_import(...)` -> `public.external_sales` (unique business + source + external id; repeat rows of one order add items). A mirror
  for analysis: it NEVER writes `core.fin_entries`, wallets or points. Times in the business's `settings.timezone`; currency its default unless given.
- **Books out:** `accounting_journal_export(business, from, to, include_test)` turns cleared `core.fin_entries` into balanced journal lines
  (entry on an account: account vs category; entries with no account: one `-ADJ` journal per day, flagged in `unbalanced_days` if they don't net).
  `GET /api/business/journal` = QuickBooks Online journal import CSV (Journal No., Journal Date, Account Name, Debits, Credits, Description, Name).
  Own account names: `public.accounting_account_map` via `accounting_account_map_set`.
- Who: `core.intake_can(business)` (owners/admins, platform admins). All tables are function-only (RLS, no policies). Reads `business_intake`.
  Page `/dashboard/data` (`components/data/bring-your-data.tsx`), FAQ `bring-your-data`.

## A store's own Shopify shop, read by MAJH (migrations 264-266, founder 2027-01-01, step 3 of the revised integration order)

- **Pull only; Shopify stays in charge.** Switch `store_sync_shopify` is OFF until MAJH's Shopify app exists (Vercel env `SHOPIFY_CLIENT_ID`,
  `SHOPIFY_CLIENT_SECRET`; app redirect `https://majhevents.com/api/shopify/oauth/callback`; webhooks incl. the three privacy topics to
  `https://majhevents.com/api/shopify/webhooks`; constants in `lib/shopify.ts`).
- Connect: `/api/shopify/oauth/start?store=&shop=` -> `shopify_connect_start` (store owner + business admin, one-time state tied to the shop, hash
  only) -> Shopify -> callback (hmac, shop regex, state) -> expiring offline token (`expiring=1`, 1 h access + 90-day refresh) ->
  `shopify_connect_complete` (service role). Tokens only in `core.store_integration_credentials`; refresh expiry in `store_integrations.sync_state`.
  Scopes, API version, interval and per-run cap are rows (`shopify_oauth_scopes`, `shopify_api_version`, `shopify_sync_minutes`, `shopify_sync_max_records`).
- Sync: `/api/cron/shopify-sync` (every 15 min, reads shops due) and "Read it now" (`POST /api/stores/shopify`, `shopify_sync_request`) -> `syncShop`
  (Admin GraphQL) -> `shopify_sync_apply(integration, products|customers|orders, rows)`, which runs `store_product_import` / `customer_import` /
  `sales_import` AS the person who connected (their permission is rechecked each run; lost -> status error). Products: active only, USD shops only,
  SKU or `SHOPIFY-<variant id>`. Customers and orders: changed since the saved cursor. Ids are Shopify's numeric ids (they match the privacy webhooks).
- Webhooks (HMAC of the raw body): app/uninstalled -> `shopify_uninstalled`; customers/redact -> `shopify_customer_redact`; customers/data_request ->
  `shopify_customer_data_request` (notifies store owners and the connector); shop/redact -> `shopify_shop_redact` (imported customers and sales go,
  products stay as the store's MAJH listings). UI `<StoreShopify>` on the store Retail tab (`#shopify`), `store_shopify_status`. FAQ `store-shopify`.
- **Caribbean ways to pay (266):** organiser payment link kinds `bimpay` (Barbados' national instant payments: a phone or e-mail alias) and `wipay`
  (wipayfinancial.com links). Provider rows `wipay` and `powertranz` are `evaluating` only (CIBC Caribbean's and RBC's e-commerce accounts run on
  Powertranz/FAC credentials issued by the bank; WiPay has no lookup or refund API). Nothing charges through them yet.

## What banks check on the site (migration 267, founder 2027-01-02)

- The seller's legal name, postal address and customer-service e-mail/phone are rows (`platform_config` `site_legal_name`, `site_legal_address`,
  `site_support_email`, `site_support_phone`; empty = not shown), read with `site_business_info()` (anon; `lib/site-business.ts`) and changed only
  with `site_business_info_set(values, reason)` (platform admins, logged in `core.site_info_log`; editor on `/dashboard/admin/site`). The footer,
  `/terms` ("Who you buy from") and `/refunds` show them. Never type the company's name or address into a page.
- `/refunds` (refunds, cancellations and delivery) quotes the platform's own rules from `site_business_info().rules` (pickup hold days, no-show
  grace, download limit and link minutes, membership grace): when a rule row changes, the page does too. Checkout and membership buying link it.
- `store_display_currency(store)`: a store whose tax place uses another currency shows "about BBD ..." beside US-dollar prices and totals
  (`public.fx_rate`); charges stay in USD.
