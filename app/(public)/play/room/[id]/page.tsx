import { notFound } from "next/navigation"
import { RoomClient } from "@/components/play/room-client"
import { isUuid } from "@/lib/streaming/kinds"

export const dynamic = "force-dynamic"
export const metadata = { title: "Match room" }

export default async function RoomPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  if (!isUuid(id)) notFound()
  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <RoomClient key={id} roomId={id} />
    </div>
  )
}
