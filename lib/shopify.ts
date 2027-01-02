import "server-only"
import crypto from "node:crypto"
import { createAdminClient } from "@/lib/supabase/server"

/*
  A store's own Shopify shop, read by MAJH (migration 264). The store connects its shop to MAJH's Shopify app (OAuth authorization code
  grant, expiring offline tokens: Shopify requires them for apps made since April 2026); MAJH then reads products, customers and orders
  with the Admin GraphQL API and hands each page to the database (shopify_sync_apply), which runs the same import functions as the
  spreadsheet imports, as the person who connected the shop. Pull only; Shopify stays in charge.
  Keys only in Vercel: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET. Shop tokens live only in core.store_integration_credentials.
*/

export const SHOPIFY_OAUTH_CALLBACK = "https://majhevents.com/api/shopify/oauth/callback"
export const SHOPIFY_WEBHOOK_URL = "https://majhevents.com/api/shopify/webhooks"
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/

export function shopifyConfigured(): boolean {
  return !!(process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET)
}
export function validShop(shop: string | null): shop is string {
  return !!shop && SHOP_RE.test(shop)
}

export function shopifyAuthorizeUrl(shop: string, state: string, scopes: string): string {
  const q = new URLSearchParams({ client_id: process.env.SHOPIFY_CLIENT_ID!, scope: scopes, redirect_uri: SHOPIFY_OAUTH_CALLBACK, state })
  return `https://${shop}/admin/oauth/authorize?${q.toString()}`
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** The callback's hmac: every other query parameter, sorted, joined as key=value with &, HMAC-SHA256 with the client secret, hex. */
export function verifyCallback(params: URLSearchParams): boolean {
  const given = params.get("hmac")
  if (!given || !process.env.SHOPIFY_CLIENT_SECRET) return false
  const pairs = [...params.entries()].filter(([k]) => k !== "hmac" && k !== "signature").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  // Shopify's libraries sign the query re-encoded (URLSearchParams); values without special characters read the same either way.
  const messages = [pairs.map(([k, v]) => `${k}=${v}`).join("&"), new URLSearchParams(pairs).toString()]
  return messages.some((m) => safeEqual(crypto.createHmac("sha256", process.env.SHOPIFY_CLIENT_SECRET!).update(m).digest("hex"), given))
}

/** A webhook's X-Shopify-Hmac-Sha256: HMAC-SHA256 of the raw body with the client secret, base64. */
export function verifyWebhook(rawBody: string, header: string | null): boolean {
  if (!header || !process.env.SHOPIFY_CLIENT_SECRET) return false
  const mine = crypto.createHmac("sha256", process.env.SHOPIFY_CLIENT_SECRET).update(rawBody, "utf8").digest("base64")
  return safeEqual(mine, header)
}

type TokenAnswer = { access_token: string; scope?: string; expires_in?: number; refresh_token?: string; refresh_token_expires_in?: number }
export type Tokens = { access: string; refresh: string | null; expiresAt: string | null; refreshExpiresAt: string | null; scopes: string[] }

async function tokenRequest(shop: string, body: Record<string, string>): Promise<Tokens> {
  const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: process.env.SHOPIFY_CLIENT_ID!, client_secret: process.env.SHOPIFY_CLIENT_SECRET!, ...body }).toString(),
    cache: "no-store",
  })
  const j = (await res.json().catch(() => ({}))) as TokenAnswer & { error?: string; error_description?: string }
  if (!res.ok || !j.access_token) {
    const err = new Error(j.error_description ?? j.error ?? `Shopify answered ${res.status}`) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  const at = (s?: number) => (s ? new Date(Date.now() + s * 1000).toISOString() : null)
  return { access: j.access_token, refresh: j.refresh_token ?? null, expiresAt: at(j.expires_in), refreshExpiresAt: at(j.refresh_token_expires_in),
    scopes: (j.scope ?? "").split(",").map((s) => s.trim()).filter(Boolean) }
}
export const exchangeCode = (shop: string, code: string) => tokenRequest(shop, { code, expiring: "1" })
const refreshTokens = (shop: string, refresh: string) => tokenRequest(shop, { grant_type: "refresh_token", refresh_token: refresh })

async function apiVersion(): Promise<string> {
  const { data } = await createAdminClient().schema("core").from("platform_config").select("value").eq("key", "shopify_api_version").maybeSingle()
  return (data?.value as string | undefined) ?? "2026-10"
}

export async function shopifyGraphql<T>(shop: string, token: string, query: string, variables: Record<string, unknown> = {}, version?: string): Promise<T> {
  const v = version ?? (await apiVersion())
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`https://${shop}/admin/api/${v}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    })
    const j = (await res.json().catch(() => ({}))) as { data?: T; errors?: Array<{ message: string; extensions?: { code?: string } }> | string }
    const throttled = res.status === 429 || (Array.isArray(j.errors) && j.errors.some((e) => e.extensions?.code === "THROTTLED"))
    if (throttled) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue }
    if (!res.ok || j.errors) {
      const msg = Array.isArray(j.errors) ? j.errors.map((e) => e.message).join("; ") : typeof j.errors === "string" ? j.errors : `Shopify answered ${res.status}`
      const err = new Error(msg) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    return j.data as T
  }
  throw new Error("Shopify kept asking MAJH to slow down; trying again next run")
}

/** Ask Shopify to tell MAJH when the app is removed (the privacy webhooks are set once in the app's own settings). */
export async function subscribeUninstall(shop: string, token: string): Promise<string | null> {
  try {
    const r = await shopifyGraphql<{ webhookSubscriptionCreate: { userErrors: Array<{ message: string }> } }>(shop, token,
      `mutation($uri: String!) { webhookSubscriptionCreate(topic: APP_UNINSTALLED, webhookSubscription: { uri: $uri }) { userErrors { message } } }`,
      { uri: SHOPIFY_WEBHOOK_URL })
    const e = r.webhookSubscriptionCreate.userErrors.map((x) => x.message).filter((m) => !/already been taken|already exists/i.test(m))
    return e.length ? e.join("; ") : null
  } catch (err) {
    return err instanceof Error ? err.message : "failed"
  }
}

// ------------------------------------------------------------------ reading a shop
type Integration = { ok: boolean; integration: string; store: string; shop: string; status: string; access_token: string | null; refresh_token: string | null
  expires_at: string | null; sync_state: Record<string, string> }

async function freshToken(i: Integration): Promise<string> {
  const admin = createAdminClient()
  if (i.access_token && (!i.expires_at || new Date(i.expires_at).getTime() > Date.now() + 120_000)) return i.access_token
  if (!i.refresh_token) throw Object.assign(new Error("Shopify's access ran out and there is no refresh token. Connect the shop again."), { reconnect: true })
  try {
    const t = await refreshTokens(i.shop, i.refresh_token)
    await admin.rpc("shopify_tokens_saved", { p_integration: i.integration, p_access: t.access, p_refresh: t.refresh, p_expires: t.expiresAt, p_refresh_expires: t.refreshExpiresAt })
    return t.access
  } catch (err) {
    const status = (err as { status?: number }).status
    const reconnect = status === 400 || status === 401
    await admin.rpc("shopify_tokens_saved", { p_integration: i.integration, p_access: null, p_refresh: null, p_expires: null, p_refresh_expires: null,
      p_error: reconnect ? "Shopify no longer accepts MAJH's access to this shop. Connect it again." : `Shopify refresh failed: ${(err as Error).message}`, p_reconnect: reconnect })
    throw err
  }
}

const money = (m?: { amount?: string } | null) => (m?.amount != null ? String(m.amount) : "")

type Page<N> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: N[] }

const PRODUCTS = `query($cursor: String) { products(first: 50, after: $cursor, query: "status:active") { pageInfo { hasNextPage endCursor }
  nodes { legacyResourceId title productType vendor descriptionHtml featuredMedia { preview { image { url } } }
    variants(first: 100) { nodes { legacyResourceId sku barcode price inventoryQuantity selectedOptions { name value } } } } } }`
type ProductNode = { legacyResourceId: string; title: string; productType: string | null; vendor: string | null; descriptionHtml: string | null
  featuredMedia: { preview?: { image?: { url: string } | null } | null } | null
  variants: { nodes: Array<{ legacyResourceId: string; sku: string | null; barcode: string | null; price: string; inventoryQuantity: number | null; selectedOptions: Array<{ name: string; value: string }> }> } }

const CUSTOMERS = `query($cursor: String, $q: String) { customers(first: 100, after: $cursor, query: $q, sortKey: UPDATED_AT) { pageInfo { hasNextPage endCursor }
  nodes { legacyResourceId firstName lastName note numberOfOrders createdAt updatedAt amountSpent { amount }
    defaultEmailAddress { emailAddress marketingState } defaultPhoneNumber { phoneNumber } lastOrder { createdAt } } } }`
type CustomerNode = { legacyResourceId: string; firstName: string | null; lastName: string | null; note: string | null; numberOfOrders: string | number
  createdAt: string; updatedAt: string; amountSpent: { amount: string } | null; defaultEmailAddress: { emailAddress: string; marketingState: string } | null
  defaultPhoneNumber: { phoneNumber: string } | null; lastOrder: { createdAt: string } | null }

const ORDERS = `query($cursor: String, $q: String) { orders(first: 100, after: $cursor, query: $q, sortKey: UPDATED_AT) { pageInfo { hasNextPage endCursor }
  nodes { legacyResourceId name createdAt updatedAt cancelledAt currencyCode
    totalPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } subtotalPriceSet { shopMoney { amount } } totalDiscountsSet { shopMoney { amount } }
    customer { legacyResourceId defaultEmailAddress { emailAddress } } lineItems(first: 20) { nodes { name quantity } } } } }`
type OrderNode = { legacyResourceId: string; name: string; createdAt: string; updatedAt: string; cancelledAt: string | null; currencyCode: string
  totalPriceSet: { shopMoney: { amount: string } }; totalTaxSet: { shopMoney: { amount: string } } | null; subtotalPriceSet: { shopMoney: { amount: string } } | null
  totalDiscountsSet: { shopMoney: { amount: string } } | null; customer: { legacyResourceId: string; defaultEmailAddress: { emailAddress: string } | null } | null
  lineItems: { nodes: Array<{ name: string; quantity: number }> } }

export type SyncReport = { shop: string; products: number; customers: number; orders: number; errors: string[] }

/** Read one connected shop and apply it. Products each run (active only); customers and orders changed since the last run. */
export async function syncShop(integrationId: string): Promise<SyncReport> {
  const admin = createAdminClient()
  const { data } = await admin.rpc("shopify_integration", { p_integration: integrationId })
  const i = data as Integration | null
  if (!i?.ok) throw new Error("not_connected")
  const report: SyncReport = { shop: i.shop, products: 0, customers: 0, orders: 0, errors: [] }
  const token = await freshToken(i)
  const version = await apiVersion()
  const { data: capRow } = await admin.schema("core").from("platform_config").select("value").eq("key", "shopify_sync_max_records").maybeSingle()
  const cap = Number(capRow?.value ?? 2500)
  const gql = <T,>(q: string, v: Record<string, unknown>) => shopifyGraphql<T>(i.shop, token, q, v, version)
  const apply = async (kind: string, rows: Record<string, string>[], opts: { currency?: string; cursor?: string; done?: boolean } = {}) => {
    const { data: r } = await admin.rpc("shopify_sync_apply", { p_integration: i.integration, p_kind: kind, p_rows: rows, p_currency: opts.currency ?? null,
      p_cursor: opts.cursor ?? null, p_done: opts.done ?? false })
    const res = r as { ok: boolean; reason?: string; result?: { reason?: string } } | null
    if (!res?.ok) report.errors.push(`${kind}: ${res?.reason ?? res?.result?.reason ?? "failed"}`)
    return !!res?.ok
  }

  const shopInfo = await gql<{ shop: { currencyCode: string } }>(`{ shop { currencyCode } }`, {})
  const currency = shopInfo.shop.currencyCode

  // products: MAJH shelves are priced in US dollars
  if (currency !== "USD") report.errors.push(`products: the shop sells in ${currency}; MAJH shelves are in USD, so products were not read`)
  else {
    let cursor: string | null = null
    do {
      const r: { products: Page<ProductNode> } = await gql<{ products: Page<ProductNode> }>(PRODUCTS, { cursor })
      const rows = r.products.nodes.flatMap((p) => p.variants.nodes.map((v) => {
        const opts = v.selectedOptions.filter((o) => !(o.name === "Title" && o.value === "Default Title")).map((o) => o.value).join(" / ")
        return {
          "Title": p.title, "Variant SKU": v.sku?.trim() || `SHOPIFY-${v.legacyResourceId}`, "Variant Barcode": v.barcode ?? "", "Variant Price": String(v.price ?? ""),
          "Variant Inventory Qty": v.inventoryQuantity == null ? "" : String(v.inventoryQuantity), "Type": p.productType ?? "", "Vendor": p.vendor ?? "",
          "Option1 Value": opts, "Image Src": p.featuredMedia?.preview?.image?.url ?? "", "Body (HTML)": (p.descriptionHtml ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 2000),
        }
      }))
      if (rows.length) { await apply("products", rows); report.products += rows.length }
      cursor = r.products.pageInfo.hasNextPage ? r.products.pageInfo.endCursor : null
    } while (cursor && report.products < cap)
  }

  // customers and orders changed since the last run
  for (const kind of ["customers", "orders"] as const) {
    const since = i.sync_state?.[`${kind}_cursor`]
    const q = since ? `updated_at:>='${since}'` : null   // oldest first; re-reading the boundary is harmless (imports match what is there)
    let cursor: string | null = null; let newest = since ?? null; let count = 0
    do {
      if (kind === "customers") {
        const r: { customers: Page<CustomerNode> } = await gql<{ customers: Page<CustomerNode> }>(CUSTOMERS, { cursor, q })
        const rows = r.customers.nodes.map((c) => ({
          "Customer ID": c.legacyResourceId, "First Name": c.firstName ?? "", "Last Name": c.lastName ?? "", "Email": c.defaultEmailAddress?.emailAddress ?? "",
          "Phone": c.defaultPhoneNumber?.phoneNumber ?? "", "Total Spent": money(c.amountSpent), "Orders Count": String(c.numberOfOrders ?? ""),
          "Created At": c.createdAt, "Last Order Date": c.lastOrder?.createdAt ?? "",
          "Accepts Email Marketing": c.defaultEmailAddress ? (c.defaultEmailAddress.marketingState === "SUBSCRIBED" ? "yes" : "no") : "", "Note": c.note ?? "",
        }))
        for (const c of r.customers.nodes) if (!newest || c.updatedAt > newest) newest = c.updatedAt
        count += rows.length
        cursor = r.customers.pageInfo.hasNextPage ? r.customers.pageInfo.endCursor : null
        if (rows.length && !(await apply("customers", rows, { cursor: newest ?? undefined }))) break
      } else {
        const r: { orders: Page<OrderNode> } = await gql<{ orders: Page<OrderNode> }>(ORDERS, { cursor, q })
        const byCurrency = new Map<string, Record<string, string>[]>()
        for (const o of r.orders.nodes) {
          if (!newest || o.updatedAt > newest) newest = o.updatedAt
          if (o.cancelledAt) continue
          const items = o.lineItems.nodes.map((l) => `${l.name}${l.quantity > 1 ? ` x${l.quantity}` : ""}`).join("; ")
          const row = { "Order ID": o.legacyResourceId, "Created At": o.createdAt, "Total": o.totalPriceSet.shopMoney.amount, "Tax": money(o.totalTaxSet?.shopMoney),
            "Subtotal": money(o.subtotalPriceSet?.shopMoney), "Discount": money(o.totalDiscountsSet?.shopMoney), "Customer ID": o.customer?.legacyResourceId ?? "",
            "Customer Email": o.customer?.defaultEmailAddress?.emailAddress ?? "", "Items": `${o.name}: ${items}`.slice(0, 500) }
          byCurrency.set(o.currencyCode, [...(byCurrency.get(o.currencyCode) ?? []), row])
        }
        count += r.orders.nodes.length
        cursor = r.orders.pageInfo.hasNextPage ? r.orders.pageInfo.endCursor : null
        let ok = true
        for (const [cur, rows] of byCurrency) ok = (await apply("orders", rows, { currency: cur })) && ok
        if (!ok) break
        if (newest) await apply("orders", [], { cursor: newest })
      }
    } while (cursor && count < cap)
    if (kind === "customers") report.customers = count; else report.orders = count
  }
  await apply("orders", [], { done: true })
  return report
}
