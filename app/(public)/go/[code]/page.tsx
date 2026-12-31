import { createHash } from "node:crypto"
import Link from "next/link"
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { AccessNotice } from "@/components/access-notice"
import { createAdminClient, createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sponsor link | MAJH" }

/*
  /go/<code>: the short link printed on a sponsor's overlay banner (migration 204). Counts the click once per viewer per
  10 seconds (placement_click, service role) and sends the viewer to the sponsor. An ended or unknown link explains
  itself instead of redirecting.
*/
export default async function ShortLinkPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ from?: string }> }) {
  const { code } = await params
  const from = (await searchParams).from === "web" ? "web" : "shortlink"
  const clean = (code ?? "").toLowerCase()
  if (!/^[a-z2-9]{7}$/.test(clean)) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <AccessNotice title="This link isn't right" reason="Sponsor links are majhevents.com/go/ followed by seven letters and numbers. Check the link on the stream and try again." backHref="/live" />
      </div>
    )
  }

  const h = await headers()
  const jar = await cookies()
  // Server pages can't set cookies, so a viewer without one is keyed by address and browser alone.
  const visitor = jar.get("majh_vid")?.value ?? "no-cookie"
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim()
  const key = createHash("sha256").update(`${visitor}|${ip}|${h.get("user-agent") ?? ""}`).digest("hex")
  let referrer: string | null = null
  try { const r = h.get("referer"); referrer = r ? new URL(r).host : null } catch { referrer = null }

  const session = await createClient()
  const { data: { user } } = await session.auth.getUser()
  // A card on a MAJH page links here with ?from=web, so its click counts as an on-MAJH click (migration 251).
  const { data } = await createAdminClient().rpc("placement_click_from", {
    p_code: clean, p_viewer_key: key, p_viewer_user: user?.id ?? null, p_referrer_host: referrer, p_surface: from,
  })
  const r = (data ?? {}) as { found?: boolean; destination_url?: string; sponsor?: string; reason?: string; website_url?: string | null }

  // The sponsor's link carries majh_ref=<code> so its own server can report a sale back to MAJH (migration 249).
  if (r.found && r.destination_url && /^https:\/\//.test(r.destination_url)) {
    let dest = r.destination_url
    try { const u = new URL(r.destination_url); u.searchParams.set("majh_ref", clean); dest = u.toString() } catch { /* keep the link as the sponsor wrote it */ }
    redirect(dest)
  }

  if (r.reason === "ended") {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6">
        <AccessNotice title="This offer has ended" reason={`${r.sponsor ?? "The sponsor"}'s offer on this stream is no longer running.`} backHref="/live" />
        {r.website_url && /^https:\/\//.test(r.website_url) && (
          <p className="text-center text-sm">
            You can still visit <a className="underline" href={r.website_url} rel="noopener noreferrer nofollow">{r.sponsor}&apos;s website</a>.
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-lg space-y-3 p-6">
      <AccessNotice title="We couldn't find this link"
        reason={r.reason === "no_destination" ? `${r.sponsor ?? "The sponsor"} hasn't set where this link goes yet.` : "No sponsor link uses this code. It may have been typed wrong."}
        backHref="/live" />
      <p className="text-center text-sm text-muted-foreground"><Link href="/live" className="underline">See what's live on MAJH</Link></p>
    </div>
  )
}
