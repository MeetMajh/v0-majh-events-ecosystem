/* The monthly spotlight (migration 240): one theme per month (rows), "Did you know" cards, and the week's article. */
export type SpotGuardian = { key: string; name: string; accent: string | null; image: string; title?: string }
export type Spotlight = {
  key: string; theme: string; headline: string; body: string; cta_label: string; cta_href: string
  has_article: boolean; article_title: string | null; guardian: SpotGuardian | null
}
export type SpotlightNow = {
  today: string
  theme: { key: string; label: string; tagline: string; month: string; guardian: SpotGuardian | null } | null
  spotlights: Spotlight[]; elsewhere: Spotlight[]; article: Spotlight | null
}

/** A random key for this browser so views are counted once a day (hashed again in the database). */
export function viewerKey() {
  try {
    let k = localStorage.getItem("majh:viewer")
    if (!k) { k = crypto.randomUUID(); localStorage.setItem("majh:viewer", k) }
    return k
  } catch { return "no-storage-viewer" }
}
