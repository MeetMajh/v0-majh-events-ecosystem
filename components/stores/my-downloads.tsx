import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/* Digital products the person bought (my_digital_items, migration 228). Each button goes through /api/stores/downloads/<item>, which
   checks the order is theirs and paid, logs the download and hands out a short-lived link to the private file. */
export type DigitalItem = { item: string; order: string; store: string; store_slug: string; name: string; file_name: string | null; bytes: number | null
  paid_at: string | null; downloads: number; limit: number }

const size = (b: number | null) => (b == null ? "" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

export function MyDownloads({ items }: { items: DigitalItem[] }) {
  if (items.length === 0) return null
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Download className="h-4 w-4" />Your downloads</CardTitle>
        <CardDescription>Digital items from your paid orders. Each can be downloaded up to its limit.</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {items.map((d) => (
          <div key={d.item} className="flex flex-wrap items-center gap-2 border-b pb-2 last:border-0">
            <div className="flex-1">
              <p className="font-medium">{d.name}</p>
              <p className="text-xs text-muted-foreground">{d.store} · order {d.order} · {d.file_name} {size(d.bytes)} · {d.downloads} of {d.limit} downloads used</p>
            </div>
            {d.downloads < d.limit
              ? <Button asChild size="sm"><a href={`/api/stores/downloads/${d.item}`}>Download</a></Button>
              : <span className="text-xs text-muted-foreground">Limit reached</span>}
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
