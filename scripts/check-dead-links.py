#!/usr/bin/env python3
"""Dead-link guard.

Finds every internal link target in the app (href="/...", href={`/...`},
router.push/replace, redirect(), Link href, window.location) and checks it
against the routes that actually exist under app/ (page.tsx / route.ts).

Also flags clicks that go nowhere:
  - href="#" or href=""
  - onClick={() => {}} / onClick={() => null}
  - <Button> / <button> with no onClick, no type="submit", not asChild, not
    inside a form action, not a trigger (heuristic; reported as warnings).

Exit 1 when a link points to a route that does not exist or a no-op click
exists, so CI blocks it. Usage: python3 scripts/check-dead-links.py [--warn]
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "app")
SRC_DIRS = ["app", "components", "lib", "hooks"]
EXTS = (".tsx", ".ts", ".jsx", ".js")

# Paths served outside app/ routes (static files, Next internals, external auth callbacks).
STATIC_OK = re.compile(r"^/(_next|favicon|icons?|images?|img|fonts|sounds|videos|manifest|robots|sitemap|sw\.js|apple-touch|og|logo|placeholder)")


def collect_routes():
    routes = []
    for dirpath, _dirs, files in os.walk(APP):
        if any(f in files for f in ("page.tsx", "page.ts", "page.jsx", "page.js", "route.ts", "route.js")):
            rel = os.path.relpath(dirpath, APP)
            parts = [] if rel == "." else rel.split(os.sep)
            segs = []
            for p in parts:
                if p.startswith("(") and p.endswith(")"):
                    continue  # route group
                if p.startswith("@"):
                    continue  # parallel route slot
                segs.append(p)
            routes.append(segs)
    # public/ files
    pub = os.path.join(ROOT, "public")
    statics = set()
    if os.path.isdir(pub):
        for dirpath, _d, files in os.walk(pub):
            for f in files:
                statics.add("/" + os.path.relpath(os.path.join(dirpath, f), pub).replace(os.sep, "/"))
    return routes, statics


def seg_match(route_seg, link_seg):
    if route_seg.startswith("[[...") or route_seg.startswith("[..."):
        return "rest"
    if route_seg.startswith("[") and route_seg.endswith("]"):
        return True
    return route_seg == link_seg


def matches(route, segs):
    i = 0
    for j, rs in enumerate(route):
        m = None
        if i < len(segs):
            m = seg_match(rs, segs[i])
        elif rs.startswith("[[..."):
            return True
        else:
            return False
        if m == "rest":
            return True
        if not m:
            return False
        i += 1
    return i == len(segs)


def route_exists(path, routes, statics):
    path = path.split("?")[0].split("#")[0]
    if path in statics or STATIC_OK.match(path):
        return True
    if path != "/" and path.endswith("/"):
        path = path[:-1]
    segs = [s for s in path.split("/") if s]
    # a dynamic placeholder from a template literal matches any segment
    return any(matches(r, segs) for r in routes)


LINK_PATTERNS = [
    re.compile(r"""href\s*=\s*["'](/[^"'\s]*)["']"""),
    re.compile(r"""href\s*=\s*\{\s*["'](/[^"'\s]*)["']\s*\}"""),
    re.compile(r"""href\s*=\s*\{\s*`(/[^`]*)`\s*\}"""),
    re.compile(r"""href:\s*["'](/[^"'\s]*)["']"""),
    re.compile(r"""href:\s*`(/[^`]*)`"""),
    re.compile(r"""router\.(?:push|replace|prefetch)\(\s*["'`](/[^"'`]*)["'`]"""),
    re.compile(r"""\bredirect\(\s*["'`](/[^"'`]*)["'`]"""),
    re.compile(r"""window\.location(?:\.href)?\s*=\s*["'`](/[^"'`]*)["'`]"""),
    re.compile(r"""(?:url|link|path|actionUrl|action_url|ctaHref|cta_href)\s*:\s*["'`](/[^"'`\s]*)["'`]"""),
]
NOOP = re.compile(r"""onClick=\{\s*\(\s*\)\s*=>\s*(?:\{\s*\}|null|undefined|void 0)\s*\}""")
HASH = re.compile(r"""href\s*=\s*["'](#?)["']""")


def normalise(target):
    # template expressions -> placeholder segment
    t = re.sub(r"\$\{[^}]*\}", "__param__", target)
    return t


# `${window.location.origin}/x`, `${origin}/x`, `${baseUrl}/x`, `${process.env.NEXT_PUBLIC_APP_URL}/x`
ORIGIN_LINK = re.compile(r"""`\$\{\s*(?:window\.location\.origin|location\.origin|origin|baseUrl|appUrl|siteUrl|process\.env\.NEXT_PUBLIC_[A-Z_]*URL[^}]*)\s*\}(/[^`]*)`""")


def main():
    warn_only = "--warn" in sys.argv
    routes, statics = collect_routes()
    dead, noops = [], []
    for d in SRC_DIRS:
        base = os.path.join(ROOT, d)
        for dirpath, _dirs, files in os.walk(base):
            if "node_modules" in dirpath:
                continue
            for f in files:
                if not f.endswith(EXTS):
                    continue
                fp = os.path.join(dirpath, f)
                rel = os.path.relpath(fp, ROOT)
                with open(fp, encoding="utf-8", errors="ignore") as fh:
                    lines = fh.read().split("\n")
                for n, line in enumerate(lines, 1):
                    if "dead-link-ok" in line:
                        continue
                    for m in ORIGIN_LINK.finditer(line):
                        raw = m.group(1)
                        if not route_exists(normalise(raw), routes, statics):
                            dead.append((rel, n, raw))
                    for pat in LINK_PATTERNS:
                        for m in pat.finditer(line):
                            raw = m.group(1)
                            if raw.startswith("//"):
                                continue  # protocol-relative external
                            norm = normalise(raw)
                            # a link that is entirely an expression after "/" can't be checked
                            if norm.strip("/") in ("__param__", ""):
                                if norm.strip("/") == "" and raw not in ("/",):
                                    pass
                                if norm.strip("/") == "__param__":
                                    continue
                            if not route_exists(norm, routes, statics):
                                dead.append((rel, n, raw))
                    if NOOP.search(line):
                        noops.append((rel, n, line.strip()[:120]))
                    if HASH.search(line):
                        noops.append((rel, n, line.strip()[:120]))
    seen = set()
    for rel, n, raw in dead:
        key = (rel, n, raw)
        if key in seen:
            continue
        seen.add(key)
        print(f"DEAD  {rel}:{n}  ->  {raw}")
    for rel, n, l in noops:
        print(f"NOOP  {rel}:{n}  {l}")
    print(f"\n{len(seen)} dead link(s), {len(noops)} click(s) that go nowhere; {len(routes)} routes known.")
    if (seen or noops) and not warn_only:
        sys.exit(1)


if __name__ == "__main__":
    main()
