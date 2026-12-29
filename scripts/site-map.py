#!/usr/bin/env python3
"""Site map: every page MAJH serves and every internal link that reaches it.

Reads app/ (pages) and the source (links) with the same rules as check-dead-links.py, then writes
lib/site-map.generated.json:
  pages[]: path pattern, file, area, title (from metadata), dynamic, signed-in only (redirects to sign-in),
           inbound (how many places link to it), sources (which files), in_nav (linked from the header,
           sidebar, footer or bottom bar), status: reachable | single_path | orphan | entry
The page directory (/explore) and the admin pathways report read this file; rows in public.site_pages
add the human parts (section, description, owner Guardian, archived). Nothing is ever deleted: a page
that looks unused is archived in its row and stays reachable from the directory.

Usage: python3 scripts/site-map.py            (write the file)
       python3 scripts/site-map.py --check    (CI: fail if the committed file is out of date)
"""
import importlib.util
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("dl", os.path.join(ROOT, "scripts", "check-dead-links.py"))
dl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dl)

OUT = os.path.join(ROOT, "lib", "site-map.generated.json")
NAV_FILES = re.compile(r"(header|sidebar|footer|bottom-nav|mobile-nav|nav-|navigation|site-nav|dashboard-nav|main-nav)", re.I)
TITLE = re.compile(r"""title\s*:\s*["'`]([^"'`]+)["'`]""")
# pages people arrive at directly (home, sign-in, links sent by e-mail/QR, overlays loaded by OBS, embeds framed by other sites)
ENTRY = re.compile(r"^/(|auth(/.*)?|overlay(/.*)?|embed(/.*)?|offline|share(/.*)?|go(/.*)?|tip/.*|play/join/.*|studio/camera/.*|widget(/.*)?)$")


def page_routes():
    out = []
    for dirpath, _dirs, files in os.walk(dl.APP):
        page = next((f for f in ("page.tsx", "page.ts", "page.jsx", "page.js") if f in files), None)
        if not page:
            continue
        rel = os.path.relpath(dirpath, dl.APP)
        parts = [] if rel == "." else rel.split(os.sep)
        segs = [p for p in parts if not (p.startswith("(") and p.endswith(")")) and not p.startswith("@")]
        fp = os.path.join(dirpath, page)
        src = open(fp, encoding="utf-8", errors="ignore").read()
        m = TITLE.search(src.split("export default")[0]) if "metadata" in src else None
        title = m.group(1).replace(" | MAJH EVENTS", "").replace(" | MAJH", "").strip() if m else None
        out.append({
            "path": "/" + "/".join(segs),
            "segs": segs,
            "file": os.path.relpath(fp, ROOT),
            "title": title,
            "dynamic": any(s.startswith("[") for s in segs),
            "signed_in": bool(re.search(r"redirect\(\s*[`\"']/auth/login", src)),
        })
    return out


def area(path):
    if path.startswith("/dashboard/admin"):
        return "admin"
    if path.startswith("/dashboard"):
        return "dashboard"
    for a in ("overlay", "embed", "auth", "studio", "play", "stores", "esports", "live", "media", "events", "help"):
        if path == f"/{a}" or path.startswith(f"/{a}/"):
            return a
    return "public"


def main():
    check = "--check" in sys.argv
    pages = page_routes()
    routes = [p["segs"] for p in pages]
    inbound = {p["path"]: set() for p in pages}
    nav = {p["path"]: False for p in pages}
    for d in dl.SRC_DIRS:
        for dirpath, _dirs, files in os.walk(os.path.join(ROOT, d)):
            if "node_modules" in dirpath:
                continue
            for f in files:
                if not f.endswith(dl.EXTS):
                    continue
                fp = os.path.join(dirpath, f)
                rel = os.path.relpath(fp, ROOT)
                is_nav = bool(NAV_FILES.search(f))
                text = open(fp, encoding="utf-8", errors="ignore").read()
                targets = set()
                for pat in dl.LINK_PATTERNS + [dl.ORIGIN_LINK]:
                    for m in pat.finditer(text):
                        raw = m.group(1)
                        if raw.startswith("//"):
                            continue
                        targets.add(dl.normalise(raw).split("?")[0].split("#")[0].rstrip("/") or "/")
                for t in targets:
                    segs = [s for s in t.split("/") if s]
                    for p in pages:
                        if dl.matches(p["segs"], segs) and p["file"] != rel:
                            inbound[p["path"]].add(rel)
                            if is_nav:
                                nav[p["path"]] = True
    rows = []
    for p in sorted(pages, key=lambda x: x["path"]):
        n = len(inbound[p["path"]])
        status = "entry" if ENTRY.match(p["path"]) else "orphan" if n == 0 else "single_path" if n == 1 else "reachable"
        rows.append({
            "path": p["path"], "file": p["file"], "area": area(p["path"]), "title": p["title"], "dynamic": p["dynamic"],
            "signed_in": p["signed_in"], "inbound": n, "sources": sorted(inbound[p["path"]])[:12], "in_nav": nav[p["path"]], "status": status,
        })
    summary = {s: sum(1 for r in rows if r["status"] == s) for s in ("reachable", "single_path", "orphan", "entry")}
    data = {"generated_by": "scripts/site-map.py", "pages": len(rows), "summary": summary, "rows": rows}
    text = json.dumps(data, indent=1, ensure_ascii=False) + "\n"
    if check:
        old = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if old != text:
            print("lib/site-map.generated.json is out of date: run python3 scripts/site-map.py and commit it.")
            sys.exit(1)
        print(f"site map up to date: {len(rows)} pages {summary}")
        return
    open(OUT, "w", encoding="utf-8").write(text)
    print(f"{len(rows)} pages: {summary}")
    for r in rows:
        if r["status"] in ("orphan", "single_path"):
            print(f"{r['status']:12} {r['path']:60} <- {', '.join(r['sources'][:2])}")


if __name__ == "__main__":
    main()
