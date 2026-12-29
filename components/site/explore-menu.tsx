"use client"

import Link from "next/link"
import { ChevronDown, Compass } from "lucide-react"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/* Header "Explore" menu (migration 239): every section and its pages, from the same directory as /explore. */
export type MenuSection = { key: string; label: string; pages: Array<{ path: string; title: string }> }

export function ExploreMenu({ sections }: { sections: MenuSection[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
        Explore <ChevronDown className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Every part of MAJH</DropdownMenuLabel>
        {sections.map((s) => (
          <DropdownMenuSub key={s.key}>
            <DropdownMenuSubTrigger>{s.label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-[70vh] w-64 overflow-y-auto">
              {s.pages.map((p) => (
                <DropdownMenuItem key={p.path} asChild><Link href={p.path}>{p.title}</Link></DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link href={`/explore?section=${s.key}`}>All of {s.label}</Link></DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href="/explore" className="font-medium"><Compass className="mr-2 h-4 w-4" />Everything on MAJH</Link></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
