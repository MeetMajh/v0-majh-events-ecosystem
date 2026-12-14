import { HistoryClient } from "@/components/play/history-client"

export const dynamic = "force-dynamic"
export const metadata = { title: "My record" }

export default function PlayHistoryPage() {
  return (
    <div className="container mx-auto max-w-4xl space-y-6 px-4 py-10">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold">My record</h1>
        <p className="text-muted-foreground">Your casual matches: who you played, and how it went. Only you can see this page.</p>
      </div>
      <HistoryClient />
    </div>
  )
}
