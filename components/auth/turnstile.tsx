"use client"

import Script from "next/script"

/*
  Cloudflare Turnstile (bot check) for the sign-up, sign-in and password-reset forms.
  Off until NEXT_PUBLIC_TURNSTILE_SITE_KEY is set. Inside a <form> it adds a hidden
  `cf-turnstile-response` field, which lib/actions.ts passes to Supabase as `captchaToken`.
  Supabase checks it only once CAPTCHA is switched on in Supabase (Auth -> Attack Protection),
  so: set the key here and deploy first, then switch it on there.
*/
export function Turnstile() {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  if (!siteKey) return null
  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
      <div className="cf-turnstile" data-sitekey={siteKey} data-theme="dark" />
    </>
  )
}
