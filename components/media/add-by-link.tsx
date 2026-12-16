"use client"

import { Link2 } from "lucide-react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { MediaUploadForm } from "@/components/media/media-upload-form"

/* Opens the media dialog on "paste a link", already set to VOD or clip; the new video's page opens when saved. */
export function AddByLink({ type, label }: { type: "vod" | "clip"; label: string }) {
  const router = useRouter()
  return (
    <MediaUploadForm
      defaultMediaType={type}
      defaultMethod="url"
      onSuccess={() => router.refresh()}
      trigger={<Button variant="outline"><Link2 className="mr-2 h-4 w-4" />{label}</Button>}
    />
  )
}
