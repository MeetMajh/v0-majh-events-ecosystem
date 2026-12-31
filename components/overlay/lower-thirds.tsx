"use client"

import { cn } from "@/lib/utils"
import { seatColor, shortLink, type BoardPlacement, type BoardSeat, type BoardState } from "@/lib/overlay-boards"

/*
  The lower-third bars for a board (migration 203). Used full-screen as the OBS source (/overlay/board/<id>) and scaled
  down as the live preview on the controller. Sponsor placements (204) render in their slots: a logo on a seat bar,
  "presented by" beside the title, a corner logo, and a banner along the bottom with its short link.
*/

type Pos = { corner: "tl" | "tr" | "bl" | "br" | "tc" | "bc" }

// Where each seat sits in the "corners" layout, by number of seats.
const CORNERS: Record<number, Pos["corner"][]> = {
  1: ["bl"],
  2: ["bl", "br"],
  3: ["tl", "tr", "bc"],
  4: ["tl", "tr", "bl", "br"],
  5: ["tl", "tr", "bl", "br", "tc"],
  6: ["tl", "tr", "bl", "br", "tc", "bc"],
  7: ["tl", "tr", "bl", "br", "tc", "bc", "bc"],
  8: ["tl", "tr", "bl", "br", "tc", "bc", "tc", "bc"],
}

function SeatBar({ seat, board, badge, align }: { seat: BoardSeat; board: BoardState; badge?: BoardPlacement; align: "left" | "right" }) {
  const color = seatColor(seat)
  const right = align === "right"
  const cmdTotal = Object.values(seat.commander_damage ?? {}).reduce((a, b) => Math.max(a, Number(b) || 0), 0)
  const start = board.format.starting_value || 1
  const pct = board.format.eliminate_at !== null ? Math.max(0, Math.min(100, (seat.value / start) * 100)) : 100
  return (
    <div className={cn("flex items-center gap-3", right && "flex-row-reverse", seat.eliminated && "opacity-60 grayscale")}>
      {board.show_avatars && (
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border-[3px] bg-black/60 shadow-lg" style={{ borderColor: color, boxShadow: `0 0 18px ${color}88` }}>
          {seat.avatar_url
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={seat.avatar_url} alt="" className="h-full w-full object-cover" />
            : <div className="flex h-full w-full items-center justify-center text-2xl font-black text-white">{seat.name.slice(0, 1).toUpperCase()}</div>}
        </div>
      )}
      <div className={cn("min-w-[280px] max-w-[460px]", right && "text-right")}>
        <div className={cn("flex items-baseline gap-3 rounded-md bg-black/70 px-3 py-1 backdrop-blur-sm", right && "flex-row-reverse")}
             style={{ boxShadow: `inset 0 0 0 1px ${color}66` }}>
          <span className="font-black tabular-nums text-white" style={{ fontSize: 34, lineHeight: 1 }}>
            {seat.eliminated && board.format.eliminate_at !== null && seat.value <= (board.format.eliminate_at ?? 0) ? "OUT" : seat.value}
          </span>
          <span className="truncate text-2xl font-semibold text-white">{seat.name}</span>
          {board.show_commander && (seat.commander_name || seat.deck_name) && (
            <span className="truncate text-base font-medium text-white/80">{seat.commander_name || seat.deck_name}</span>
          )}
          {badge?.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={badge.image_url} alt={badge.sponsor} className="ml-auto h-7 max-w-[90px] object-contain" />
          )}
          {badge?.image_url && badge.disclosure && <Label text={badge.disclosure} />}
        </div>
        <div className={cn("mt-1 flex items-center gap-2", right && "flex-row-reverse")}>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/15">
            <div className={cn("h-full rounded-full transition-all duration-500", right && "ml-auto")} style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}, ${color}cc)` }} />
          </div>
          {board.format.poison_out !== null && seat.poison > 0 && (
            <span className="rounded bg-green-700/90 px-1.5 text-xs font-bold text-white">☠ {seat.poison}</span>
          )}
          {board.format.commander_damage_out !== null && cmdTotal > 0 && (
            <span className="rounded bg-orange-700/90 px-1.5 text-xs font-bold text-white">⚔ {cmdTotal}</span>
          )}
        </div>
      </div>
    </div>
  )
}

/* The disclosure on a sponsor (migration 249): "Paid partnership" or "Sponsor"; MAJH promoting itself carries none. */
function Label({ text }: { text: string }) {
  return <span className="shrink-0 rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black">{text}</span>
}

const CORNER_CLASS: Record<Pos["corner"], string> = {
  tl: "top-6 left-8",
  tr: "top-6 right-8",
  bl: "bottom-6 left-8",
  br: "bottom-6 right-8",
  tc: "top-6 left-1/2 -translate-x-1/2",
  bc: "bottom-6 left-1/2 -translate-x-1/2",
}

export function LowerThirds({ board, contained = false }: { board: BoardState; contained?: boolean }) {
  const seats = board.seats
  const placements = board.placements ?? []
  const badgeFor = (seat: number) =>
    placements.find((p) => p.slot === "seat_badge" && p.seat === seat) ?? placements.find((p) => p.slot === "seat_badge" && p.seat === null)
  const title = placements.find((p) => p.slot === "title_sponsor")
  const corner = placements.find((p) => p.slot === "corner_bug")
  const banner = placements.find((p) => p.slot === "lower_third_banner")
  const showTitle = board.show_title && (board.title || title)

  return (
    <div className={cn("pointer-events-none inset-0 select-none text-white", contained ? "absolute" : "fixed")} style={{ fontFamily: "inherit" }}>
      {showTitle && (
        <div className="absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black/70 px-5 py-1.5 text-lg font-bold backdrop-blur-sm">
          {board.title && <span>{board.title}{board.game_number > 1 ? ` · Game ${board.game_number}` : ""}</span>}
          {title?.image_url && (
            <span className="flex items-center gap-2 text-sm font-medium text-white/80">
              presented by
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={title.image_url} alt={title.sponsor} className="h-7 max-w-[120px] object-contain" />
              {title.disclosure && <Label text={title.disclosure} />}
            </span>
          )}
        </div>
      )}

      {corner?.image_url && (
        <div className="absolute right-1/2 top-16 flex translate-x-1/2 items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={corner.image_url} alt={corner.sponsor} className="h-10 max-w-[160px] object-contain opacity-90" />
          {corner.disclosure && <Label text={corner.disclosure} />}
        </div>
      )}

      {board.layout === "corners" ? (
        seats.map((s, i) => {
          const c = (CORNERS[seats.length] ?? CORNERS[4])[i] ?? "bc"
          return (
            <div key={s.seat} className={cn("absolute", CORNER_CLASS[c])}>
              <SeatBar seat={s} board={board} badge={badgeFor(s.seat)} align={c === "tr" || c === "br" ? "right" : "left"} />
            </div>
          )
        })
      ) : (
        <div className={cn("absolute inset-x-8 flex flex-wrap justify-between gap-4", board.layout === "top" ? "top-6" : "bottom-6")}>
          {seats.map((s, i) => (
            <SeatBar key={s.seat} seat={s} board={board} badge={badgeFor(s.seat)} align={i >= seats.length / 2 ? "right" : "left"} />
          ))}
        </div>
      )}

      {banner && (
        <div className={cn("absolute left-1/2 flex -translate-x-1/2 items-center gap-4 rounded-lg bg-black/80 px-5 py-2 shadow-xl backdrop-blur-sm",
                           board.layout === "bottom" ? "bottom-32" : "bottom-28")}
             style={{ boxShadow: `inset 0 0 0 1px ${board.accent_color || "#7c3aed"}88` }}>
          {banner.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={banner.image_url} alt="" className="h-10 max-w-[120px] object-contain" />
          )}
          {banner.disclosure && <Label text={banner.disclosure} />}
          <div className="text-lg font-bold">{banner.headline}</div>
          <div className="rounded-md px-3 py-1 text-base font-bold" style={{ background: board.accent_color || "#7c3aed" }}>
            {banner.cta_label ? `${banner.cta_label} · ` : ""}{shortLink(banner.short_code)}
          </div>
        </div>
      )}
    </div>
  )
}
