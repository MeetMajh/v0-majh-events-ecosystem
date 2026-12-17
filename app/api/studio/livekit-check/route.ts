import { GET as streamingCheck } from "../streaming-check/route"

// Kept for existing links; the full check (LiveKit + Mux) is /api/studio/streaming-check.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  return streamingCheck(request)
}
