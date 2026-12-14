"use client"

import { useState } from "react"
import { AlertTriangle, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { RoundCheck } from "@/lib/tournament-controller-actions"

/*
  The round gate (D-039). Shown when a round still has open items: unreported or disputed matches, drops in
  open matches, unpaired players, open tickets, missing decklists. The organizer goes back to fix them, or
  overrides with a reason; the override (who, when, what was open, why) goes into the tournament review.
*/

function describe(item: Record<string, unknown>): string {
  const parts: string[] = []
  if (item.table != null) parts.push(`Table ${item.table}`)
  if (item.players) parts.push(String(item.players))
  if (item.player) parts.push(String(item.player))
  if (item.title) parts.push(String(item.title))
  if (item.status) parts.push(`(${String(item.status).replace(/_/g, " ")})`)
  if (item.reason) parts.push(`: ${String(item.reason)}`)
  return parts.join(" ")
}

export function RoundGateDialog({
  check,
  open,
  onOpenChange,
  onOverride,
  pending,
}: {
  check: RoundCheck | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onOverride: (reason: string) => void
  pending?: boolean
}) {
  const [reason, setReason] = useState("")
  if (!check) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {check.ready ? <CheckCircle2 className="h-5 w-5 text-green-500" /> : <AlertTriangle className="h-5 w-5 text-amber-500" />}
            Round {check.round}: {check.ready ? "ready to close" : "not ready to close"}
          </DialogTitle>
          <DialogDescription>
            A round closes when every match is reported and verified, drops are settled, and nothing else is open.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-72 space-y-4 overflow-y-auto text-sm">
          {check.open_items.map((group) => (
            <div key={group.kind}>
              <p className="font-medium">
                {group.label} ({group.count})
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {group.items.slice(0, 12).map((item, i) => (
                  <li key={i}>{describe(item)}</li>
                ))}
                {group.items.length > 12 && <li>…and {group.items.length - 12} more</li>}
              </ul>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <Label htmlFor="override-reason">Override and continue anyway</Label>
          <Textarea
            id="override-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What was missed and why you're moving on (kept with your name for the tournament review)"
            rows={3}
          />
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Go back and fix
          </Button>
          <Button variant="destructive" disabled={pending || reason.trim().length < 5} onClick={() => onOverride(reason.trim())}>
            Override and close round
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
