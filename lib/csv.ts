/**
 * A small RFC 4180 CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF, a byte-order
 * mark, and tab- or semicolon-separated files (the separator is guessed from the header line). Returns one object per data
 * row keyed by the header text, so the database maps headers to fields (store_product_import, migration 219).
 */
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const src = text.replace(/^\uFEFF/, "")
  const firstLine = src.slice(0, src.search(/\r?\n|$/))
  const counts: Array<[string, number]> = [",", "\t", ";"].map((d) => [d, firstLine.split(d).length])
  const sep = counts.sort((a, b) => b[1] - a[1])[0][0]

  const table: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += c
      continue
    }
    if (c === '"' && field === "") { quoted = true; continue }
    if (c === sep) { row.push(field); field = ""; continue }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++
      row.push(field); table.push(row); row = []; field = ""
      continue
    }
    field += c
  }
  if (field !== "" || row.length) { row.push(field); table.push(row) }

  const nonEmpty = table.filter((r) => r.some((v) => v.trim() !== ""))
  if (!nonEmpty.length) return { headers: [], rows: [] }
  const seen = new Map<string, number>()
  const headers = nonEmpty[0].map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base} (${n})`
  })
  const rows = nonEmpty.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])))
  return { headers, rows }
}
