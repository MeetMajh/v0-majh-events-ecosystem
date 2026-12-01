"use client"

import { useState } from "react"
import ArchitectClient from "./architect-client"
import AIAssistantClient from "./ai-assistant-client"

/*
  The Architect page's tabs, which until now did not switch anything.

  page.tsx rendered three <a href="#schema">, <a href="#context">,
  <a href="#ai-assist"> links. There were no elements with those ids, no
  handler, and no state — so the first one was permanently styled as active
  and clicking any of them scrolled nowhere. Below them it rendered
  <ArchitectClient /> unconditionally, which is the Database Snapshot. The
  assistant was exported from ai-assistant-client.tsx and imported by
  nothing.

  Tab state has to live in a client component, and page.tsx is a server
  component because it awaits requireAdmin(). Hence this wrapper. The visual
  treatment is carried over from the markup it replaces, so the page looks
  the same; the difference is that the tabs are now tabs.

  Two tabs, not three. The third file in this directory,
  schema-client.tsx, posts to /api/ai/run — a route that does not exist in
  this repository (app/api/ai/ contains only `context`). It is an earlier,
  cruder draft of the assistant: a textarea that JSON-dumps whatever comes
  back. Mounting it would add a button that cannot work, so it stays
  unmounted and is named here instead of being left to be rediscovered.
*/

type TabId = "context" | "assistant"

const TABS: { id: TabId; label: string }[] = [
  { id: "context", label: "Database Snapshot" },
  { id: "assistant", label: "AI Assistant" },
]

export default function ArchitectTabs() {
  const [active, setActive] = useState<TabId>("context")

  return (
    <div className="border border-border rounded-lg bg-card overflow-hidden">
      <div className="border-b border-border bg-muted/40 flex gap-0" role="tablist">
        {TABS.map((t) => {
          const isActive = active === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`architect-panel-${t.id}`}
              onClick={() => setActive(t.id)}
              className={`px-6 py-3 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                isActive
                  ? "text-foreground border-primary"
                  : "text-muted-foreground border-transparent hover:bg-muted/60"
              }`}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      <div className="p-6">
        {/*
          Both panels stay mounted and the inactive one is hidden, rather
          than being unmounted. The assistant holds the conversation id and
          the thread in component state, so unmounting it on a tab change
          would silently start a new conversation every time someone looked
          at the schema.
        */}
        <div
          id="architect-panel-context"
          role="tabpanel"
          hidden={active !== "context"}
        >
          <ArchitectClient />
        </div>
        <div
          id="architect-panel-assistant"
          role="tabpanel"
          hidden={active !== "assistant"}
        >
          <AIAssistantClient />
        </div>
      </div>
    </div>
  )
}
