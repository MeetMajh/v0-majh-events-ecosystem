"use client"

import { useState, useTransition } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Globe, Loader2, Clock, CheckCircle2, AlertCircle } from "lucide-react"
import { toast } from "sonner"

interface W8Form {
  id: string
  status: string
  tax_year: number
  review_note?: string | null
  attested_outside_us?: boolean | null
}

interface Props {
  form: W8Form | null
  defaultName?: string | null
  defaultCountry?: string | null
  /** Points from prizes held for a tax review (my_rewards().w9.foreign_held_points). */
  heldPoints?: number
}

/**
 * W-8BEN for players who are not US persons (migration 116, D-021). Prizes to these players are
 * held for a tax review: US-source prizes to nonresidents generally carry 30% withholding, and
 * whether remote skill-based play is foreign-source is for a CPA to confirm.
 */
export function W8benFormCard({ form, defaultName, defaultCountry, heldPoints = 0 }: Props) {
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const country = (defaultCountry ?? "").length === 2 ? (defaultCountry ?? "").toUpperCase() : ""
  const [f, setF] = useState({
    legalName: defaultName ?? "",
    citizenshipCountry: country,
    residenceCountry: country,
    addressLine1: "",
    city: "",
    postalCode: "",
    dateOfBirth: "",
    foreignTinLastFour: "",
    treatyCountry: "",
    attestedOutsideUs: false,
    certificationAccepted: false,
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((prev) => ({ ...prev, [k]: e.target.value }))

  const submit = () => {
    if (!f.certificationAccepted) {
      toast.error("Please accept the certification")
      return
    }
    startTransition(async () => {
      const res = await fetch("/api/tax/submit-w8ben", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(f),
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(out.error || "Failed to submit the W-8BEN")
        return
      }
      toast.success("W-8BEN submitted")
      setOpen(false)
      window.location.reload()
    })
  }

  const canSubmit = !form || form.status === "rejected" || form.status === "submitted"

  return (
    <Card className="border-border/50">
      <CardHeader>
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
            <Globe className="h-6 w-6 text-muted-foreground" />
          </div>
          <div>
            <CardTitle className="flex items-center gap-2">
              Tax Information (W-8BEN)
              {form?.status === "verified" && (
                <Badge variant="outline" className="border-emerald-500/20 bg-emerald-500/10 text-emerald-500">Verified</Badge>
              )}
              {form?.status === "submitted" && (
                <Badge variant="outline" className="border-amber-500/20 bg-amber-500/10 text-amber-500">Pending Review</Badge>
              )}
            </CardTitle>
            <CardDescription className="mt-1">
              For players who are not US citizens or US tax residents. Use this instead of a W-9.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {heldPoints > 0 && (
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-5 w-5 text-amber-500" />
              <p className="text-sm text-muted-foreground">
                {heldPoints.toLocaleString()} prize points are waiting for a tax review. Prizes to players
                outside the US are reviewed before they reach your balance; we will add them or contact you.
              </p>
            </div>
          </div>
        )}
        {form?.status === "verified" && (
          <div className="flex items-start gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-4">
            <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-500" />
            <p className="text-sm text-muted-foreground">
              Your W-8BEN is on file. It stays valid until the end of {form.tax_year + 3}.
            </p>
          </div>
        )}
        {form?.status === "rejected" && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/20 bg-red-500/10 p-4">
            <AlertCircle className="mt-0.5 h-5 w-5 text-red-500" />
            <p className="text-sm text-muted-foreground">
              Your W-8BEN was not accepted{form.review_note ? `: ${form.review_note}` : ""}. Please correct it and submit it again.
            </p>
          </div>
        )}

        {canSubmit && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="w-full">
                <Globe className="mr-2 h-4 w-4" />
                {form?.status === "submitted" ? "Correct W-8BEN" : "Submit W-8BEN"}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Submit W-8BEN</DialogTitle>
                <DialogDescription>Certificate of foreign status for US tax withholding.</DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2">
                <div className="space-y-2">
                  <Label htmlFor="w8-name">Legal name</Label>
                  <Input id="w8-name" value={f.legalName} onChange={set("legalName")} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="w8-cit">Citizenship (country code)</Label>
                    <Input id="w8-cit" value={f.citizenshipCountry} onChange={set("citizenshipCountry")} maxLength={2} placeholder="BB" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="w8-res">Residence (country code)</Label>
                    <Input id="w8-res" value={f.residenceCountry} onChange={set("residenceCountry")} maxLength={2} placeholder="BB" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="w8-addr">Residence address (not a P.O. box)</Label>
                  <Input id="w8-addr" value={f.addressLine1} onChange={set("addressLine1")} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="w8-city">City</Label>
                    <Input id="w8-city" value={f.city} onChange={set("city")} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="w8-post">Postal code</Label>
                    <Input id="w8-post" value={f.postalCode} onChange={set("postalCode")} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="w8-dob">Date of birth</Label>
                    <Input id="w8-dob" type="date" value={f.dateOfBirth} onChange={set("dateOfBirth")} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="w8-tin">Foreign tax no. (last 4)</Label>
                    <Input id="w8-tin" value={f.foreignTinLastFour} onChange={set("foreignTinLastFour")} maxLength={4} placeholder="optional" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="w8-treaty">Tax treaty country, if you claim one</Label>
                  <Input id="w8-treaty" value={f.treatyCountry} onChange={set("treatyCountry")} maxLength={2} placeholder="optional" />
                </div>

                <div className="flex items-start gap-2 pt-2">
                  <Checkbox
                    id="w8-attest"
                    checked={f.attestedOutsideUs}
                    onCheckedChange={(c) => setF((prev) => ({ ...prev, attestedOutsideUs: c === true }))}
                  />
                  <label htmlFor="w8-attest" className="text-xs leading-tight text-muted-foreground">
                    I certify that I take part in MAJH tournaments entirely from outside the United States. I understand
                    that I am responsible for reporting and paying any taxes, customs duties or import fees in my country
                    of residence.
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="w8-cert"
                    checked={f.certificationAccepted}
                    onCheckedChange={(c) => setF((prev) => ({ ...prev, certificationAccepted: c === true }))}
                  />
                  <label htmlFor="w8-cert" className="text-xs leading-tight text-muted-foreground">
                    Under penalties of perjury, I certify that I am not a U.S. citizen or U.S. tax resident, that I am the
                    beneficial owner of the prizes, and that the information above is true, correct and complete.
                  </label>
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={submit} disabled={isPending}>
                  {isPending ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting...</>) : "Submit W-8BEN"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        <p className="text-center text-xs text-muted-foreground">
          A W-8BEN stays valid until the end of the third calendar year after you sign it.
        </p>
      </CardContent>
    </Card>
  )
}
