/*
  The virtual game store (migrations 196-198). Types for what store_floor / store_event_board / my_store_life return,
  and plain-English text for every refusal reason the store_* functions can give. Client-safe: no secrets here.
*/

export type LiveState = {
  state: "available" | "reserved" | "pending" | "occupied" | "held" | "unavailable"
  why?: string; note?: string; until?: string; from?: string; match?: string; tournament?: string; booking?: string
}
export type Unit = {
  id: string; kind: string; kind_label: string; family: "tabletop" | "station" | "room" | "other"; number: number; code: string
  label: string | null; room: string | null; furniture: string | null; seats: number; status: "available" | "maintenance" | "closed"
  status_note?: string | null; is_feature: boolean; accessible: boolean; bookable: boolean; hourly_cents: number
  config: Record<string, unknown>; active: boolean; live: LiveState
}
export type Furniture = { id: string; kind: string; kind_label: string; label: string; room: string | null; active: boolean }
export type Room = { id: string; name: string; floor: number; width: number; height: number }
export type Box = { room?: string; x: number; y: number; w: number; h: number; r?: number; off?: boolean }
export type Kind = { kind: string; label: string; family: string; prefix: string; numbering: string; default_seats: number; default_count: number; sort: number }
export type FurnitureKind = { kind: string; label: string; units: number; unit_kind: string | null; w: number; h: number; sort: number }
export type StoreInfo = {
  id: string; slug: string; name: string; tagline: string | null; about: string | null; address: string | null; city: string | null
  region: string | null; country: string | null; timezone: string; website: string | null; phone: string | null; logo_url: string | null
  hours: Array<{ day: number; open: string; close: string }>; is_public: boolean; settings: Record<string, number>
}
export type Floor = {
  ok: true; at: string; staff: boolean; manager: boolean; store: StoreInfo
  layout: { id: string | null; name: string | null; positions: Record<string, Box> }
  layouts: Array<{ id: string; name: string; active: boolean }>
  rooms: Room[]; furniture: Furniture[]; units: Unit[]; kinds: Kind[]; furniture_kinds: FurnitureKind[]
}

export const STATE_STYLE: Record<LiveState["state"], { label: string; cls: string }> = {
  available:   { label: "Available",   cls: "bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300" },
  reserved:    { label: "Reserved soon", cls: "bg-sky-500/15 border-sky-500 text-sky-700 dark:text-sky-300" },
  pending:     { label: "Waiting for check-in", cls: "bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300" },
  occupied:    { label: "In use",      cls: "bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-300" },
  held:        { label: "Held for an event", cls: "bg-violet-500/15 border-violet-500 text-violet-700 dark:text-violet-300" },
  unavailable: { label: "Unavailable", cls: "bg-zinc-500/15 border-zinc-500 text-zinc-600 dark:text-zinc-400" },
}

const REASONS: Record<string, string> = {
  sign_in: "Sign in first.",
  not_found: "That isn't here any more. Refresh the page.",
  not_public: "This store isn't open to the public yet.",
  not_store_manager: "Only the store's owners and managers can do that.",
  empty_file: "That file has no rows.",
  too_many_rows: "That file is too big for one import. Split it into smaller files.",
  no_sku_column: "No SKU or barcode column found. Add one, or rename yours to SKU.",
  no_name_column: "No product name column found. Add one, or rename yours to Name.",
  bad_option: "That import setting isn't one MAJH knows.",
  switched_off: "This is switched off on MAJH right now.",
  no_account: "Connect a Stripe account first.",
  already_connected: "This business already has a different Stripe account connected.",
  unknown_provider: "That system isn't one MAJH connects to yet.",
  not_store_staff: "Only the store's team can do that.",
  not_staff: "Only the organiser or the store's team can do that.",
  not_organizer: "Only the tournament's organisers can do that.",
  not_yours: "That belongs to someone else.",
  not_open: "That's already finished or cancelled.",
  bad_slug: "The web address must be 3 to 50 lowercase letters, numbers or dashes.",
  slug_taken: "That web address is taken. Try another.",
  bad_name: "Give it a name of 2 to 80 characters.",
  bad_timezone: "Pick a time zone from the list.",
  store_limit: "You already own five stores. Ask MAJH to raise the limit.",
  not_business_admin: "You aren't an owner or admin of that business.",
  too_many: "That's more than allowed in one go.",
  unknown_field: "Something in that form isn't a setting we know.",
  unknown_setting: "One of those settings isn't one we know.",
  bad_website: "The website must start with https://",
  person_not_found: "No MAJH account with that username or email.",
  unknown_role: "Pick a role from the list.",
  last_owner: "A store needs at least one owner.",
  owners_add_owners: "Only an owner can add another owner.",
  last_room: "A store needs at least one room.",
  name_taken: "That name is already used here.",
  bad_size: "Rooms are 10 to 400 feet on each side.",
  unknown_kind: "Pick a kind from the list.",
  bad_count: "Add between 1 and 64 at a time.",
  furniture_not_found: "That piece of furniture isn't in this store.",
  room_not_found: "That room isn't in this store.",
  code_taken: "Another unit already uses that code.",
  bad_code: "Codes are 1 to 8 letters, numbers or dashes.",
  bad_status: "Pick available, maintenance or closed.",
  bad_config: "That station setup didn't save. Check the fields.",
  bad_value: "One of the values isn't valid.",
  bad_label: "Labels are 1 to 24 characters.",
  label_taken: "Another piece of furniture already has that label.",
  bad_positions: "The layout didn't save. Try again.",
  bad_position: "Something on the plan is off the grid. Move it back inside the room.",
  layout_in_use: "Switch to another layout before deleting this one.",
  not_bookable: "This one can't be booked online. Ask at the front desk.",
  unavailable: "This one is out of service right now.",
  party_too_big: "Your group is bigger than this unit seats.",
  bad_time: "Check the start and end times.",
  in_the_past: "That time has passed.",
  too_far_ahead: "That's further ahead than this store takes bookings.",
  too_long: "That's longer than this store allows for one booking.",
  off_grid: "Bookings start and end on the store's half-hour grid.",
  booking_limit: "You already have the most upcoming bookings this store allows.",
  taken: "Someone already has that time. Pick another time or unit.",
  bad_kind: "Pick a booking type.",
  tournament_not_in_store: "That tournament isn't linked to this store.",
  none_free: "Nothing of that kind is free right now.",
  too_early: "Check-in opens 30 minutes before the booking.",
  bad_action: "That action isn't available.",
  overlaps_another_shift: "That person already has a shift at that time.",
  not_on_team: "Add them to the team first (Team, below).",
  not_editable: "That shift has started or finished; it can't be changed.",
  outside_shift: "Clock-in opens 30 minutes before the shift and closes when it ends.",
  not_clocked_in: "Clock in first.",
  unknown_system: "Pick a reporting system from the list.",
  not_in_store: "Link this tournament to a store first.",
  match_finished: "That match is finished.",
  bye: "A bye doesn't need a table.",
  unit_not_found: "That table or station isn't in this store.",
  unit_unavailable: "That table or station is out of service.",
  unit_in_use: "Another match is on that table.",
  unknown_category: "Pick a category from the list.",
  unknown_tax_category: "Pick a tax category from the list.",
  missing_fields: "SKU, name, category and price are needed.",
  sku_taken: "Another product already uses that SKU.",
  bad_reason: "Pick a reason for the stock change.",
  bad_qty: "Enter a quantity other than zero.",
  wrong_sign: "Received and returned stock is positive; sold and damaged stock is negative.",
  note_required: "Say why (a note is needed for adjustments and transfers).",
  not_enough_stock: "Not enough in stock for that.",
  no_file: "That digital item has no file attached yet.",
  file_too_big: "That file is too big.",
  bad_file_name: "Give the file a shorter name (up to 120 characters).",
  bad_key: "That file doesn't belong to this product.",
  download_limit: "The download limit for that item is reached.",
  bad_origin: "Websites must look like https://www.yourstore.com (no path).",
  unknown_guardian: "Pick at least one Guardian.",
  unknown_key: "This widget key isn't a store's key.",
  host_not_allowed: "This website isn't on the store's allowed list.",
  checkout_off: "This store doesn't take online payment yet. Hold it and pay at the counter.",
  no_business: "Pick the business that sells first (Online checkout, step 1).",
  no_tax_place: "Pick where the store collects sales tax first (Online checkout, step 2).",
  empty: "Your cart is empty.",
  too_many_items: "That's more than 20 different items in one order.",
  product_not_found: "Something in your cart is no longer for sale. Refresh the page.",
  duplicate_product: "An item is in the cart twice. Refresh the page.",
  free_item: "Free items can't be bought online; ask at the counter.",
  tax_problem: "Sales tax couldn't be worked out for an item. The store needs to check its tax category.",
  bad_method: "Pick card or wallet.",
  too_many_open_orders: "You have three unpaid orders open. Pay or cancel one first (My store visits).",
  insufficient_funds: "Not enough in your MAJH wallet.",
  wallet_frozen: "Your wallet is on hold. Contact support.",
  not_paid: "That order isn't paid.",
  not_refundable: "That order can't be refunded now.",
  already_paid_out: "That order was already paid out to the store; refund it in your own till and tell MAJH finance.",
  reason_required: "Give a reason for the refund.",
  platform_admins_only: "Only MAJH platform admins can do that.",
  own_store: "MAJH's own stores aren't paid out; the money is already in MAJH's books.",
  reference_required: "Enter the transfer reference.",
  more_than_held: "That's more than MAJH holds for this store.",
  owners_only: "Only the store's owners can do that.",
  business_not_set_up: "That business isn't fully set up on MAJH yet. Ask MAJH to finish it.",
  business_fixed: "This store already has orders in its business's books; the business can't be changed.",
  unknown_tax_place: "Pick a place from the list.",
  tax_place_fixed: "This store has taxed orders in that place; only MAJH can change it now.",
}

export function reasonText(r: unknown, fallback = "That didn't work. Try again."): string {
  if (typeof r === "string" && REASONS[r]) return REASONS[r]
  if (typeof r === "string" && r) return r.replace(/_/g, " ")
  return fallback
}

export function money(cents: number | null | undefined): string {
  if (cents == null) return "—"
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })
}

export function inZone(iso: string | null | undefined, tz: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }): string {
  if (!iso) return ""
  try { return new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz }).format(new Date(iso)) } catch { return new Date(iso).toLocaleString() }
}

/* "2026-12-24" + "18:30" in the store's time zone -> ISO instant */
export function zonedToIso(date: string, time: string, tz: string): string {
  const [y, mo, d] = date.split("-").map(Number)
  const [h, mi] = time.split(":").map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(guess)).reduce<Record<string, string>>((a, p) => { a[p.type] = p.value; return a }, {})
  const asTz = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute)
  return new Date(guess - (asTz - guess)).toISOString()
}

export function todayIn(tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
  return p
}

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
