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
  Points do not expire; vouchers last 90 days and return as points.
- **Ranking points are not MAJH Points.** `tournament_results.points_awarded`
  and `tournament_player_stats.points` are standings, never converted.
- **No figure is invented.** Tax rates, 1099 thresholds and valuations live in
  `core.tax_rates`, `core.tax_reporting_thresholds` and `core.reward_valuation`
  with their sources. If one is missing, the operation is refused — that is
  correct behaviour, not a bug to work around.

- **Tax is multi-component** (migration 100): rates are PROVISIONAL until a
  person verifies them (`tax.rate_verify`, four eyes, finance page → Tax); a
  voucher needs a verified rate and a recorded registration for every tax at
  the event's locality. Caribbean profiles are stored but not chargeable until
  multi-currency settlement exists; planning rates are never charged.
- **W-9 tiers** (migration 102, D-018): asked at $600 of prizes, reminded at
  $1,200, and from $1,800 a prize is refused until the W-9 is on file.
  `my_rewards().w9` drives the player banner and the verification page;
  `rewards_finance().prizes[].w9_stage` drives the prize register. Tiers live in
  `core.w9_policy` and are never edited in code.
- **W-8BEN and foreign prizes** (migration 116, D-021): a player who is not a US person files a
  W-8BEN (`/api/tax/submit-w8ben`, with the "plays only from outside the US" attestation); the
  W-9 tiers apply to US persons only. `core.tax_status(user, date)` is us | foreign | conflict |
  unknown. While `core.foreign_prize_policy` is `hold`, every prize to a W-8BEN player is held
  (`hold_kind = 'foreign'`) and finance releases it with `loyalty.prize_hold_release` (four eyes,
  saying how the 30% withholding was handled). `foreign_source` needs a CPA name and sign-off
  date - a new row, never an edit, never set from code.
- **Held prizes and W-9 review** (migration 103, D-019): a prize that would take a
  player without a W-9 to $1,800 is HELD (`core.prize_holds`, points reserved in
  the pool) and released automatically when the W-9 arrives; finance can cancel
  a hold (`loyalty.prize_hold_cancel`, four eyes). Staff list and review W-9s only
  through `tax_forms_for_review` / `review_tax_form` — forms are private to the
  player, so direct table reads return nothing.
- **Other currencies** (migration 103): rewards keep their US-dollar value;
  outside the US it is converted at a VERIFIED rate (`core.reward_fx_rates`,
  `fx.rate_verify`, four eyes) and local tax is added on top. Books stay in USD.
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
  A table whose guesses stop will refuse unnamed saves (stage 2).
- Rewards admin pages still read `MAJH_EVENTS_TENANT_ID` as the issuer. New code
  takes the tenant from the route or session; do not add more uses of the constants
  in `lib/tenant-brands.ts`.

