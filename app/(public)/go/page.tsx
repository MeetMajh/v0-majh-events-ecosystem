import { GoHub } from "@/components/mobile/go-hub"

export const metadata = { title: "Play, stream or post", description: "Everything you can start on MAJH from your phone or tablet." }

/* /go: the + button in the bottom bar. Everything a person can start from a phone or tablet, one tap each. */
export default function GoPage() {
  return <GoHub />
}
