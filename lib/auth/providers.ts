import "server-only"

/*
  Which social sign-ins are switched on in Supabase (Authentication -> Providers). Read from the
  project's public auth settings, so a button only appears once its provider really works.
*/
export async function enabledProviders(): Promise<{ discord: boolean; google: boolean; apple: boolean }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  const none = { discord: false, google: false, apple: false }
  if (!url || !key) return none
  try {
    const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, next: { revalidate: 300 } })
    if (!res.ok) return none
    const body = (await res.json()) as { external?: Record<string, boolean> }
    return {
      discord: Boolean(body.external?.discord),
      google: Boolean(body.external?.google),
      apple: Boolean(body.external?.apple),
    }
  } catch {
    return none
  }
}
