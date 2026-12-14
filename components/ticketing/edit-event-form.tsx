"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Save } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"

type EventRow = {
  id: string
  name: string
  description: string | null
  location_name: string | null
  location_city: string | null
  starts_at: string
  ends_at: string | null
  capacity: number | null
  is_online: boolean | null
  online_url: string | null
}

// <input type="datetime-local"> wants local "YYYY-MM-DDTHH:mm"
const toLocal = (iso: string | null) => {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function EditEventForm({ event }: { event: EventRow }) {
  const router = useRouter()
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  const [f, setF] = useState({
    name: event.name,
    description: event.description || "",
    location_name: event.location_name || "",
    location_city: event.location_city || "",
    starts_at: toLocal(event.starts_at),
    ends_at: toLocal(event.ends_at),
    capacity: event.capacity?.toString() || "",
    is_online: !!event.is_online,
    online_url: event.online_url || "",
  })
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v })

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!f.name.trim() || !f.starts_at) {
      toast({ title: "Name and start time are required", variant: "destructive" })
      return
    }
    setSaving(true)
    const { data, error } = await createClient()
      .from("events")
      .update({
        name: f.name.trim(),
        description: f.description || null,
        location_name: f.is_online ? null : f.location_name || null,
        location_city: f.is_online ? null : f.location_city || null,
        starts_at: new Date(f.starts_at).toISOString(),
        ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null,
        capacity: f.capacity ? parseInt(f.capacity, 10) : null,
        is_online: f.is_online,
        online_url: f.is_online ? f.online_url || null : null,
      })
      .eq("id", event.id)
      .select("id")
    setSaving(false)
    if (error || !data?.length) {
      toast({
        title: "Not saved",
        description: error?.message || "Your account can't edit this event. Only its business's managers can.",
        variant: "destructive",
      })
      return
    }
    toast({ title: "Event saved" })
    router.push(`/dashboard/ticketing/${event.id}`)
    router.refresh()
  }

  return (
    <Card>
      <CardHeader><CardTitle>Edit event</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="name">Name</Label><Input id="name" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
          <div className="space-y-2"><Label htmlFor="desc">Description</Label><Textarea id="desc" rows={4} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="starts">Starts</Label><Input id="starts" type="datetime-local" value={f.starts_at} onChange={(e) => set("starts_at", e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="ends">Ends</Label><Input id="ends" type="datetime-local" value={f.ends_at} onChange={(e) => set("ends_at", e.target.value)} /></div>
          </div>
          <div className="flex items-center gap-2"><Switch id="online" checked={f.is_online} onCheckedChange={(v) => set("is_online", v)} /><Label htmlFor="online">Online event</Label></div>
          {f.is_online ? (
            <div className="space-y-2"><Label htmlFor="url">Online link</Label><Input id="url" value={f.online_url} onChange={(e) => set("online_url", e.target.value)} /></div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="loc">Venue</Label><Input id="loc" value={f.location_name} onChange={(e) => set("location_name", e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="city">City</Label><Input id="city" value={f.location_city} onChange={(e) => set("location_city", e.target.value)} /></div>
            </div>
          )}
          <div className="space-y-2"><Label htmlFor="cap">Capacity (blank = no limit)</Label><Input id="cap" type="number" min={1} value={f.capacity} onChange={(e) => set("capacity", e.target.value)} /></div>
          <Button type="submit" disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save changes</Button>
        </form>
      </CardContent>
    </Card>
  )
}
