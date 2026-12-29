import "server-only"
import { createHash, createHmac } from "node:crypto"

/*
  Cloudflare R2, the video archive (retention plan phase 4, migration 191). R2 speaks the S3 API; requests are signed here
  with AWS Signature V4 (region "auto"), so there is no extra SDK. Keys live only in Vercel env:
  R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET. The bucket is private: viewers get short-lived links.
*/

type R2Config = { account: string; keyId: string; secret: string; bucket: string }

export function r2Config(): R2Config | null {
  const account = process.env.R2_ACCOUNT_ID?.trim()
  const keyId = process.env.R2_ACCESS_KEY_ID?.trim()
  const secret = process.env.R2_SECRET_ACCESS_KEY?.trim()
  const bucket = process.env.R2_BUCKET?.trim()
  return account && keyId && secret && bucket ? { account, keyId, secret, bucket } : null
}

export function r2Missing(): string[] {
  return ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"].filter((k) => !process.env[k]?.trim())
}

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex")
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest()
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const encKey = (key: string) => key.split("/").map(enc).join("/")

function signingKey(secret: string, date: string) {
  return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), "auto"), "s3"), "aws4_request")
}

function canonicalQuery(q: Record<string, string>) {
  return Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join("&")
}

function stamp(now = new Date()) {
  const iso = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
  return { amz: iso, date: iso.slice(0, 8) }
}

/** One signed request to the bucket. */
export async function r2Request(
  method: "GET" | "PUT" | "POST" | "DELETE" | "HEAD",
  key: string,
  opts: { query?: Record<string, string>; body?: Buffer | string; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<Response> {
  const c = r2Config()
  if (!c) throw new Error(`R2 is not set up (missing ${r2Missing().join(", ")})`)
  const host = `${c.account}.r2.cloudflarestorage.com`
  const path = key ? `/${c.bucket}/${encKey(key)}` : `/${c.bucket}`
  const query = opts.query ?? {}
  const { amz, date } = stamp()
  const payloadHash = opts.body === undefined ? sha256("") : sha256(opts.body)
  const headers: Record<string, string> = { host, "x-amz-date": amz, "x-amz-content-sha256": payloadHash, ...(opts.headers ?? {}) }
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort()
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]))
  const canonical = [method, path, canonicalQuery(query), names.map((n) => `${n}:${lower[n]}`).join("\n") + "\n", names.join(";"), payloadHash].join("\n")
  const scope = `${date}/auto/s3/aws4_request`
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, sha256(canonical)].join("\n")
  const signature = createHmac("sha256", signingKey(c.secret, date)).update(toSign).digest("hex")
  const auth = `AWS4-HMAC-SHA256 Credential=${c.keyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`
  const qs = canonicalQuery(query)
  const sendHeaders = { ...headers }
  delete (sendHeaders as Record<string, string>).host
  return fetch(`https://${host}${path}${qs ? `?${qs}` : ""}`, {
    method,
    headers: { ...sendHeaders, authorization: auth },
    body: opts.body === undefined ? undefined : new Uint8Array(typeof opts.body === "string" ? Buffer.from(opts.body) : opts.body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    cache: "no-store",
  })
}

/** A short-lived link a browser can play or download directly from the private bucket. */
export function r2SignedUrl(key: string, expiresSeconds = 6 * 3600, filename?: string): string {
  const c = r2Config()
  if (!c) throw new Error(`R2 is not set up (missing ${r2Missing().join(", ")})`)
  const host = `${c.account}.r2.cloudflarestorage.com`
  const path = `/${c.bucket}/${encKey(key)}`
  const { amz, date } = stamp()
  const scope = `${date}/auto/s3/aws4_request`
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${c.keyId}/${scope}`,
    "X-Amz-Date": amz,
    "X-Amz-Expires": String(Math.min(Math.max(60, expiresSeconds), 7 * 24 * 3600)),
    "X-Amz-SignedHeaders": "host",
  }
  if (filename) query["response-content-disposition"] = `attachment; filename="${filename.replace(/["\\\r\n]/g, "")}"`
  const canonical = ["GET", path, canonicalQuery(query), `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n")
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, sha256(canonical)].join("\n")
  const signature = createHmac("sha256", signingKey(c.secret, date)).update(toSign).digest("hex")
  return `https://${host}${path}?${canonicalQuery(query)}&X-Amz-Signature=${signature}`
}

async function expectOk(res: Response, what: string) {
  if (!res.ok) throw new Error(`R2 ${what} failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 300)}`)
  return res
}

export async function r2Put(key: string, body: Buffer, contentType: string) {
  await expectOk(await r2Request("PUT", key, { body, headers: { "content-type": contentType } }), "upload")
}

export async function r2Size(key: string): Promise<number | null> {
  const res = await r2Request("HEAD", key)
  if (res.status === 404) return null
  await expectOk(res, "check")
  return Number(res.headers.get("content-length") ?? 0)
}

export async function r2Delete(key: string) {
  const res = await r2Request("DELETE", key)
  if (res.status !== 404) await expectOk(res, "delete")
}

const PART = 64 * 1024 * 1024 // R2: every part but the last the same size, at least 5 MB

/**
 * Streams a download (e.g. Mux's master MP4) into the bucket as a multipart upload, 64 MB at a time, without holding the
 * whole file. Returns the bytes written; aborts the upload on any failure so no half-file is left behind.
 */
export async function r2UploadStream(key: string, source: ReadableStream<Uint8Array>, contentType: string): Promise<number> {
  const init = await expectOk(await r2Request("POST", key, { query: { uploads: "" }, headers: { "content-type": contentType } }), "start upload")
  const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(await init.text())?.[1]
  if (!uploadId) throw new Error("R2 did not return an upload id")
  const parts: Array<{ n: number; etag: string }> = []
  let total = 0
  try {
    const reader = source.getReader()
    let chunks: Uint8Array[] = []
    let size = 0
    const flush = async () => {
      if (!size) return
      const buf = Buffer.concat(chunks, size)
      chunks = []
      size = 0
      const n = parts.length + 1
      const res = await expectOk(await r2Request("PUT", key, { query: { partNumber: String(n), uploadId }, body: buf, timeoutMs: 300_000 }), `part ${n}`)
      const etag = res.headers.get("etag")
      if (!etag) throw new Error(`R2 gave no tag for part ${n}`)
      parts.push({ n, etag })
      total += buf.length
    }
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      let v = value
      while (v.length) {
        const take = Math.min(v.length, PART - size)
        chunks.push(v.subarray(0, take))
        size += take
        v = v.subarray(take)
        if (size === PART) await flush()
      }
    }
    await flush()
    if (!parts.length) throw new Error("The download was empty")
    const xml = `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag}</ETag></Part>`).join("")}</CompleteMultipartUpload>`
    await expectOk(await r2Request("POST", key, { query: { uploadId }, body: xml, headers: { "content-type": "application/xml" } }), "finish upload")
    return total
  } catch (err) {
    await r2Request("DELETE", key, { query: { uploadId } }).catch(() => undefined)
    throw err
  }
}

/** Writes, reads back and deletes a tiny object: proves the keys and bucket work. */
export async function r2SelfTest(): Promise<{ ok: boolean; detail: string }> {
  const missing = r2Missing()
  if (missing.length) return { ok: false, detail: `Missing in Vercel: ${missing.join(", ")}` }
  const key = `_majh-check/${Date.now()}.txt`
  try {
    await r2Put(key, Buffer.from("majh archive check"), "text/plain")
    const size = await r2Size(key)
    const signed = await fetch(r2SignedUrl(key, 120), { cache: "no-store" })
    const text = await signed.text()
    await r2Delete(key)
    if (size !== 18 || text !== "majh archive check") return { ok: false, detail: `Read back ${size} bytes / "${text.slice(0, 40)}"` }
    return { ok: true, detail: `Bucket ${r2Config()!.bucket}: write, read, signed link and delete all work.` }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * A short-lived link a browser can PUT one file to (digital products, migration 228). Only the host is signed, so the browser
 * may send any content type; the server checks the size in the bucket before recording the file. Needs the bucket's CORS to
 * allow PUT from majhevents.com (r2EnsureUploadCors).
 */
export function r2SignedPutUrl(key: string, expiresSeconds = 15 * 60): string {
  const c = r2Config()
  if (!c) throw new Error(`R2 is not set up (missing ${r2Missing().join(", ")})`)
  const host = `${c.account}.r2.cloudflarestorage.com`
  const path = `/${c.bucket}/${encKey(key)}`
  const { amz, date } = stamp()
  const scope = `${date}/auto/s3/aws4_request`
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${c.keyId}/${scope}`,
    "X-Amz-Date": amz,
    "X-Amz-Expires": String(Math.min(Math.max(60, expiresSeconds), 3600)),
    "X-Amz-SignedHeaders": "host",
  }
  const canonical = ["PUT", path, canonicalQuery(query), `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n")
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, sha256(canonical)].join("\n")
  const signature = createHmac("sha256", signingKey(c.secret, date)).update(toSign).digest("hex")
  return `https://${host}${path}?${canonicalQuery(query)}&X-Amz-Signature=${signature}`
}

/** Allows browsers on these origins to PUT straight to the bucket (and GET signed links). Needs a key allowed to change bucket settings. */
export async function r2EnsureUploadCors(origins: string[]): Promise<{ ok: boolean; detail: string }> {
  const rules = `<CORSConfiguration><CORSRule>${origins.map((o) => `<AllowedOrigin>${o}</AllowedOrigin>`).join("")}<AllowedMethod>PUT</AllowedMethod><AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`
  const md5 = createHash("md5").update(rules).digest("base64")
  const res = await r2Request("PUT", "", { query: { cors: "" }, body: rules, headers: { "content-type": "application/xml", "content-md5": md5 } })
  if (res.ok) return { ok: true, detail: `Uploads from ${origins.join(", ")} are allowed.` }
  return { ok: false, detail: `R2 answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}` }
}

/*
  Presigned links for MAJH Recorder (migration 236): a recorder holds no storage keys, so the app signs exactly the requests one job
  needs. Any method, any extra query (multipart part numbers), only the host signed. Links last at most an hour.
*/
export function r2Presign(method: "GET" | "PUT" | "POST" | "DELETE", key: string, expiresSeconds = 15 * 60, extra: Record<string, string> = {}): string {
  const c = r2Config()
  if (!c) throw new Error(`R2 is not set up (missing ${r2Missing().join(", ")})`)
  const host = `${c.account}.r2.cloudflarestorage.com`
  const path = `/${c.bucket}/${encKey(key)}`
  const { amz, date } = stamp()
  const scope = `${date}/auto/s3/aws4_request`
  const query: Record<string, string> = {
    ...extra,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${c.keyId}/${scope}`,
    "X-Amz-Date": amz,
    "X-Amz-Expires": String(Math.min(Math.max(60, expiresSeconds), 3600)),
    "X-Amz-SignedHeaders": "host",
  }
  const canonical = [method, path, canonicalQuery(query), `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n")
  const toSign = ["AWS4-HMAC-SHA256", amz, scope, sha256(canonical)].join("\n")
  const signature = createHmac("sha256", signingKey(c.secret, date)).update(toSign).digest("hex")
  return `https://${host}${path}?${canonicalQuery(query)}&X-Amz-Signature=${signature}`
}

/** Starts a multipart upload; returns its id. */
export async function r2MultipartStart(key: string, contentType: string): Promise<string> {
  const res = await expectOk(await r2Request("POST", key, { query: { uploads: "" }, headers: { "content-type": contentType } }), "start upload")
  const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await res.text())?.[1]
  if (!id) throw new Error("R2 did not return an upload id")
  return id
}

/** Finishes a multipart upload from its parts' numbers and tags. */
export async function r2MultipartComplete(key: string, uploadId: string, parts: Array<{ n: number; etag: string }>) {
  const xml = `<CompleteMultipartUpload>${[...parts].sort((a, b) => a.n - b.n).map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag.replace(/[<>&]/g, "")}</ETag></Part>`).join("")}</CompleteMultipartUpload>`
  await expectOk(await r2Request("POST", key, { query: { uploadId }, body: xml, headers: { "content-type": "application/xml" } }), "finish upload")
}

export async function r2MultipartAbort(key: string, uploadId: string) {
  await r2Request("DELETE", key, { query: { uploadId } }).catch(() => undefined)
}

/** Keys under a prefix (up to `max`). */
export async function r2List(prefix: string, max = 5000): Promise<string[]> {
  const keys: string[] = []
  let token: string | undefined
  do {
    const query: Record<string, string> = { "list-type": "2", prefix, "max-keys": "1000" }
    if (token) query["continuation-token"] = token
    const res = await expectOk(await r2Request("GET", "", { query }), "list")
    const xml = await res.text()
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"))
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined
  } while (token && keys.length < max)
  return keys
}

/** Deletes many keys, 1000 per request. */
export async function r2DeleteMany(keys: string[]) {
  const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  for (let i = 0; i < keys.length; i += 1000) {
    const body = `<Delete><Quiet>true</Quiet>${keys.slice(i, i + 1000).map((k) => `<Object><Key>${x(k)}</Key></Object>`).join("")}</Delete>`
    const md5 = createHash("md5").update(body).digest("base64")
    await expectOk(await r2Request("POST", "", { query: { delete: "" }, body, headers: { "content-type": "application/xml", "content-md5": md5 } }), "delete many")
  }
}
