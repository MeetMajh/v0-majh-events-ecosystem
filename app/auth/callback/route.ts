import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

/*
  Where Supabase sends people back after Discord / Google / Apple sign-in, identity linking, and
  e-mail links: exchanges the one-time code for a session, then goes to `next` (same site only).
*/
export async function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get("code")
  const nextParam = url.searchParams.get("next") ?? "/dashboard"
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/dashboard"

  const providerError = url.searchParams.get("error_description") ?? url.searchParams.get("error")
  if (providerError) {
    return NextResponse.redirect(new URL(`/auth/login?error=${encodeURIComponent(providerError)}`, url.origin))
  }
  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      // An e-mail link opened on another device has no code verifier here: the address is
      // confirmed all the same, so ask them to sign in (and keep where they were going).
      const msg = /verifier/i.test(error.message) ? "Your email is confirmed. Please sign in." : error.message
      return NextResponse.redirect(new URL(`/auth/login?error=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}`, url.origin))
    }
  }
  return NextResponse.redirect(new URL(next, url.origin))
}
