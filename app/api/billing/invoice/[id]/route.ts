import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { stripe } from "@/lib/stripe"

/* Invoice download on Usage & Billing: the invoices row is read with the member's own session (RLS),
   then Stripe's PDF link for that invoice is opened. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const origin = new URL(request.url).origin
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.redirect(`${origin}/auth/login?next=%2Fdashboard%2Ffinancial%2Fusage`)

  const { data: invoice } = await supabase.from("invoices").select("id, stripe_invoice_id").eq("id", id).maybeSingle()
  if (!invoice?.stripe_invoice_id) {
    return NextResponse.json({ error: "You can't open this invoice: it isn't yours, or it wasn't issued through Stripe." }, { status: 404 })
  }
  const inv = await stripe.invoices.retrieve(invoice.stripe_invoice_id)
  const url = inv.invoice_pdf || inv.hosted_invoice_url
  if (!url) return NextResponse.json({ error: "Stripe hasn't produced a PDF for this invoice yet." }, { status: 409 })
  return NextResponse.redirect(url)
}
