import { PhoneCamera } from "@/components/streaming/phone-camera"

export const dynamic = "force-dynamic"
export const metadata = { title: "Phone camera for MAJH Studio", robots: { index: false } }

/*
  /studio/camera/<token>: opened on a phone (scan the code shown in MAJH Studio). No app and no sign-in: the link is
  the key. The phone sends its camera (and, if chosen, its microphone) to the Studio that made the link.
*/
export default async function PhoneCameraPage(props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params
  return <PhoneCamera token={token} />
}
