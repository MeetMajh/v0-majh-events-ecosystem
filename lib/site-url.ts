/**
 * Where this deployment actually lives.
 *
 * WHY THIS EXISTS
 *
 * Four places built a URL like this:
 *
 *   `${process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"}/dashboard`
 *
 * NEXT_PUBLIC_SITE_URL has never been set in Vercel. So in production that
 * expression evaluated to http://localhost:3000, and the two that mattered
 * were the links in authentication email:
 *
 *   sign-up confirmation -> http://localhost:3000/dashboard
 *   password reset       -> http://localhost:3000/auth/update-password
 *
 * Nobody noticed, because Supabase quietly rescued it. An emailRedirectTo
 * that does not match the project's Redirect URL allow list is REJECTED and
 * replaced with the Site URL, and the allow list holds only
 * https://majhevents.com/** and four v0.app entries. So the mail went to
 * https://majhevents.com and the links worked — at the homepage, not at the
 * page they named.
 *
 * For sign-up that is cosmetic. For password reset it is not: the recovery
 * token lands on `/`, where nothing handles it, so the reset cannot be
 * completed. A broken flow that looks like a working one, held up by a
 * fallback in this repository and an allow list in another system, neither
 * of which was doing what the code said.
 *
 * That is the shape of defect this estate keeps finding: a guard that never
 * runs, a default that silently stands in for a decision. `|| localhost` is
 * the same thing. It cannot fail, so it can never tell you it is wrong.
 *
 * So: in production, an unset NEXT_PUBLIC_SITE_URL is an error, loudly, at
 * the point of use. In development it still falls back to localhost, because
 * there it is the right answer rather than a guess.
 *
 * NOTE FOR WHOEVER SETS IT. NEXT_PUBLIC_* variables are inlined by Next at
 * BUILD time, so adding it in Vercel does nothing to the deployment already
 * running — it takes a redeploy. And the value has to match the Supabase
 * Redirect URL allow list, or Supabase will substitute the Site URL again
 * and this whole exercise buys nothing.
 */
export function siteUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL ?? "")
    .trim()
    .replace(/\/+$/, "");

  if (configured) return configured;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "NEXT_PUBLIC_SITE_URL is not set on this deployment, so there is no " +
        "honest way to build a link back to this site. Set it in Vercel to " +
        "the production origin (for example https://majhevents.com, no " +
        "trailing slash), make sure that origin is in the Supabase " +
        "Authentication → URL Configuration allow list, and redeploy — " +
        "NEXT_PUBLIC_ values are baked in at build time.",
    );
  }

  return "http://localhost:3000";
}
