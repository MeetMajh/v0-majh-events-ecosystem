"use client"

import { useState } from "react"
import { Check, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"

/* Share this page: the phone's share sheet where there is one, otherwise copy the link. */
export function ShareLinkButton({ title, text }: { title: string; text?: string }) {
  const [copied, setCopied] = useState(false)
  async function share() {
    const url = window.location.href
    if (navigator.share) {
      try { await navigator.share({ title, text, url }); return } catch { /* closed the sheet: fall through to copy */ }
    }
    await navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Button onClick={share} variant="outline" size="sm" className="print:hidden">
      {copied ? <Check className="mr-2 h-4 w-4" /> : <Share2 className="mr-2 h-4 w-4" />}
      {copied ? "Link copied" : "Share"}
    </Button>
  )
}
