import { redirect } from "next/navigation"

/* Recordings now live in the media library: every studio and OBS replay, upload and clip, with real counts. */
export default function RecordingsPage() {
  redirect("/dashboard/media/library")
}
