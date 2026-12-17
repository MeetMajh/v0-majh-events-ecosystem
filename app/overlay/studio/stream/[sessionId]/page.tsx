import { StreamViewer } from "@/components/streaming/stream-viewer"
import { AccessNotice } from "@/components/access-notice"

export const dynamic = "force-dynamic"
export const metadata = { title: "MAJH Studio recording" }

/*
  What LiveKit records for a MAJH Studio stream (web egress, lib/streaming/recording.ts): the stream exactly as viewers
  see it (the phone's or computer's screen filling the frame, the camera in the corner, sound on), full frame, no
  controls. Opened only with the recorder key the server gives the recorder.
*/
export default async function StudioRecordingPage(props: {
  params: Promise<{ sessionId: string }>
  searchParams: Promise<{ key?: string }>
}) {
  const { sessionId } = await props.params
  const { key } = await props.searchParams
  if (!key) {
    return (
      <div className="bg-black p-6">
        <AccessNotice title="Recording page" reason="This page is what MAJH records for a Studio stream. It opens only for the recorder." backHref="/live" />
      </div>
    )
  }
  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black">
      <StreamViewer sessionId={sessionId} recorderKey={key} />
    </div>
  )
}
