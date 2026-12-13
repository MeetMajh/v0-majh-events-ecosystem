import Link from "next/link"
import { Logo } from "@/components/logo"
import { SignUpForm } from "@/components/auth/sign-up-form"
import { SocialSignIn } from "@/components/auth/social-sign-in"
import { enabledProviders } from "@/lib/auth/providers"

export const metadata = { title: "Sign Up" }

export default async function SignUpPage(props: {
  searchParams: Promise<{ error?: string; next?: string }>
}) {
  const searchParams = await props.searchParams
  const error = searchParams.error
  const next = searchParams.next?.startsWith("/") && !searchParams.next.startsWith("//") ? searchParams.next : undefined
  const providers = await enabledProviders()

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,oklch(0.45_0.18_300)_0%,transparent_60%)] opacity-15" />
      <div className="relative w-full max-w-lg space-y-8">
        <div className="flex flex-col items-center gap-4">
          <Logo />
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Join MAJH EVENTS</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Create your account and unlock the full ecosystem
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3">
            <p className="text-center text-sm text-destructive">{error}</p>
          </div>
        )}

        <SocialSignIn discord={providers.discord} next={next} />
        <SignUpForm next={next} />

        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href="/auth/login" className="font-medium text-primary transition-colors hover:text-primary/80">
            Log in
          </Link>
        </p>
      </div>
    </div>
  )
}
