"use client"

import { Turnstile } from "@/components/auth/turnstile"
import { resetPassword } from "@/lib/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export function ForgotPasswordForm() {
  return (
    <form action={resetPassword} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          placeholder="you@example.com"
          required
          autoComplete="email"
        />
      </div>
      <Turnstile />
      <Button type="submit" className="w-full">
        Send Reset Link
      </Button>
    </form>
  )
}
