import { NextResponse } from "next/server"
import { enabledProviders } from "@/lib/auth/providers"

export async function GET() {
  return NextResponse.json(await enabledProviders(), { headers: { "Cache-Control": "public, max-age=300" } })
}
