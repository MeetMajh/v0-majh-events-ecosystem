"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { joinTournament, leaveTournament } from "@/lib/wallet-tournament-actions"
import { Loader2, Wallet } from "lucide-react"
import { toast } from "sonner"

export function RegistrationButton({
  tournamentId,
  isRegistered,
  isOpen,
  isFull,
  entryFeeCents = 0,
  returnPath,
  tournamentName,
}: {
  tournamentId: string
  isRegistered: boolean
  isOpen: boolean
  isFull: boolean
  entryFeeCents?: number
  /** where to come back to after adding funds */
  returnPath?: string
  tournamentName?: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [registered, setRegistered] = useState(isRegistered)
  const [short, setShort] = useState<{ need: number; have: number } | null>(null)
  const [payOrganizer, setPayOrganizer] = useState<number | null>(null)

  if (!isOpen) {
    return <Button disabled variant="outline">Registration Closed</Button>
  }

  const handleAction = () => {
    setError(null)
    startTransition(async () => {
      if (registered) {
        // Leave tournament
        const result = await leaveTournament(tournamentId)
        if (result.error) {
          setError(result.error)
          toast.error(result.error)
        } else {
          setRegistered(false)
          if (result.refunded) {
            toast.success("Withdrawn and refunded to wallet")
          } else if (result.refundFromOrganizer) {
            toast.success("Withdrawn. You paid the organiser directly, so ask them for your refund.")
          } else {
            toast.success("Successfully withdrawn from tournament")
          }
          router.refresh()
        }
      } else {
        // Join tournament using wallet
        const result = await joinTournament(tournamentId)
        
        if (result.insufficientFunds) {
          // Not an error to dismiss: show what's needed and the way to the wallet (no automatic entry)
          setShort({ need: result.requiredCents ?? entryFeeCents, have: result.balanceCents ?? 0 })
        } else if (result.error) {
          setError(result.error)
          toast.error(result.error)
        } else {
          setRegistered(true)
          if (result.payOrganizer) {
            setPayOrganizer(result.entryFeeCents ?? entryFeeCents)
            toast.success("Registered. Pay the entry fee to the organiser to confirm your place.")
          } else {
            toast.success("Successfully joined tournament!")
          }
          router.refresh()
        }
      }
    })
  }

  const buttonText = registered 
    ? "Withdraw" 
    : isFull 
      ? "Tournament Full" 
      : entryFeeCents > 0 
        ? `Join ($${(entryFeeCents / 100).toFixed(2)})` 
        : "Join Free"

  return (
    <div>
      <Button
        onClick={handleAction}
        disabled={pending || (isFull && !registered)}
        variant={registered ? "outline" : "default"}
        className="gap-2"
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : entryFeeCents > 0 && !registered ? (
          <Wallet className="h-4 w-4" />
        ) : null}
        {buttonText}
      </Button>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {payOrganizer !== null && (
        <p className="mt-3 max-w-sm rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          You&apos;re registered. Pay the ${(payOrganizer / 100).toFixed(2)} entry fee to the organiser (at the venue or as they direct);
          they mark you paid. MAJH doesn&apos;t take entry fees online.
        </p>
      )}
      {short && (
        <div className="mt-3 max-w-sm rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">
            The entry fee is ${(short.need / 100).toFixed(2)}; your wallet has ${(short.have / 100).toFixed(2)}.
          </p>
          <p className="mt-1 text-muted-foreground">
            Add at least ${(Math.max(0, short.need - short.have) / 100).toFixed(2)}, then come back and press Join. Adding funds doesn&apos;t enter you.
          </p>
          <Button asChild size="sm" className="mt-2 gap-2">
            <a href={`/dashboard/wallet?need=${short.need - short.have}&return=${encodeURIComponent(returnPath ?? (typeof window !== "undefined" ? window.location.pathname : "/esports/tournaments"))}${tournamentName ? `&for=${encodeURIComponent(tournamentName)}` : ""}`}>
              <Wallet className="h-4 w-4" /> Add funds to my wallet
            </a>
          </Button>
        </div>
      )}
    </div>
  )
}
