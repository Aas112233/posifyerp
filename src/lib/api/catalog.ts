"use client"

// The browser's window onto the catalog masters: products, and the five small reference
// tables every picker in the app lists — units, categories, brands, VAT types and price
// channels.
//
// WHY THIS FILE EXISTS
//   Every one of those pickers used to read a seeded client-side collection. A VAT type
//   picked from that copy was a percentage the database had never stored, a product was a
//   row the till could not sell, and a customer's price list was a string nobody priced
//   against. The collections are deleted; this module is the only place that knows the
//   master endpoints, so a screen cannot invent a second reading of them.
//
// TWO KINDS OF LIST, AND THE DIFFERENCE MATTERS
//   The five masters are genuinely small and bounded (tens of rows, no search box in the
//   UI) — they are fetched whole, and cached for a few seconds because a form may open two
//   pickers over the same table. Products and customers are not small and are never
//   fetched whole: their searches go to the server, because a picker that filtered a
//   loaded page would silently stop finding the 5001st product.
//
// NO DERIVED FIGURE CROSSES THIS BOUNDARY
//   A product body has no `stock`; a price channel has no price count; nothing here can
//   send a total. The contracts in `src/lib/server/contracts` refuse those fields, and a
//   type that offered one would be the first step to a screen expecting it (`AGENTS.md`,
//   Data layer).
//
// MONEY AND QUANTITIES ARE STRINGS
//   `price`, `cost`, `stock`, `fraction` and every rate arrive as decimal strings because
//   they are `numeric` in the database. They are typed as `string` here on purpose. A
//   caller may parse one to compare or to colour a cell; a caller may not turn one into a
//   figure it submits, because the server derives every stored amount from its own tables.

import * as React from "react"
import { apiPage, apiRequest, buildQuery, type CursorPage } from "./client"

// ---------------------------------------------------------------------------
// Small reference masters
// ---------------------------------------------------------------------------

/** A unit of measure. `abbreviation` is the code printed documents key on. */
export type UnitOption = {
  id: string
  name: string
  abbreviation: string
  isBase: boolean
  /** The fixed size of a pack in base units, e.g. Carton = "24". Null when it varies per product. */
  defaultFraction: string | null
  /** Products holding this unit as a pack row or as their base unit. Deletion guard. */
  productCount: number
}

export type CategoryOption = {
  id: string
  name: string
  parentId: string | null
  parentName: string | null
  productCount: number
}

export type BrandOption = {
  id: string
  name: string
  productCount: number
}

/** `rate` is the percentage as filed, e.g. "15" — a string, because the column is numeric. */
export type VatTypeOption = {
  id: string
  name: string
  rate: string
  kind: "sale" | "purchase" | "both"
  note: string | null
}

/**
 * A shelf designation. `code` is the join key products and customers carry, which is why
 * it is never patched — see `priceChannelPatchSchema`.
 */
export type PriceChannelOption = {
  id: string
  code: string
  name: string
  note: string | null
  isDefault: boolean
  status: "active" | "archived"
  pricedProducts: number
}

const REFERENCE_TTL_MS = 15_000

/**
 * One cached in-flight promise per list.
 *
 * WHY A CACHE AT ALL: the masters are read by many pickers and a form can mount two of them
 * in the same render (a VAT type and a price list on the customer dialog). Without this,
 * opening one dialog is three identical GETs. It is a promise cache rather than a data
 * cache so two simultaneous mounts share the request instead of racing it.
 *
 * WHY A SHORT TTL AND NOT INDEFINITE: an operator who adds a VAT type and reopens the form
 * must see it. Fifteen seconds is shorter than the time it takes to create one and come
 * back, and the stale window never outlives a page's own session.
 */
const referenceCache = new Map<string, { at: number; promise: Promise<unknown> }>()

function cachedList<T>(key: string, load: (signal?: AbortSignal) => Promise<T[]>): Promise<T[]> {
  const hit = referenceCache.get(key)
  if (hit && Date.now() - hit.at < REFERENCE_TTL_MS) return hit.promise as Promise<T[]>
  const promise = load().catch((error: unknown) => {
    // A failed read must not be remembered: caching a refusal would keep a form's picker
    // empty for the rest of the TTL after a momentary 503.
    referenceCache.delete(key)
    throw error
  })
  referenceCache.set(key, { at: Date.now(), promise })
  return promise
}

/** Drop a master's cached copy. Called after a write, so the next picker sees the new row. */
export function invalidateCatalogCache(key?: keyof typeof CATALOG_PATHS): void {
  if (key) referenceCache.delete(CATALOG_PATHS[key])
  else referenceCache.clear()
}

const CATALOG_PATHS = {
  units: "/api/v1/units",
  categories: "/api/v1/categories",
  brands: "/api/v1/brands",
  vatTypes: "/api/v1/vat-types",
  priceChannels: "/api/v1/price-channels",
} as const

export function listUnits(): Promise<UnitOption[]> {
  return cachedList("units", async () => {
    const { data } = await apiRequest<UnitOption[]>(CATALOG_PATHS.units)
    return data
  })
}

export function listCategories(): Promise<CategoryOption[]> {
  return cachedList("categories", async () => {
    const { data } = await apiRequest<CategoryOption[]>(CATALOG_PATHS.categories)
    return data
  })
}

export function listBrands(): Promise<BrandOption[]> {
  return cachedList("brands", async () => {
    const { data } = await apiRequest<BrandOption[]>(CATALOG_PATHS.brands)
    return data
  })
}

export function listVatTypes(): Promise<VatTypeOption[]> {
  return cachedList("vatTypes", async () => {
    const { data } = await apiRequest<VatTypeOption[]>(CATALOG_PATHS.vatTypes)
    return data
  })
}

export function listPriceChannels(): Promise<PriceChannelOption[]> {
  return cachedList("priceChannels", async () => {
    const { data } = await apiRequest<PriceChannelOption[]>(CATALOG_PATHS.priceChannels)
    return data
  })
}

// ---------------------------------------------------------------------------
// Master writes
// ---------------------------------------------------------------------------

export type UnitCreateBody = {
  name: string
  abbreviation: string
  isBase?: boolean
  /** Base units in one pack, as a decimal string. Only a base unit may pin one (and then it is "1"). */
  defaultFraction?: string
}

export async function createUnit(body: UnitCreateBody, idempotencyKey: string): Promise<UnitOption> {
  const { data } = await apiRequest<UnitOption>(CATALOG_PATHS.units, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  invalidateCatalogCache("units")
  return data
}

export async function updateUnit(id: string, patch: Partial<UnitCreateBody>): Promise<UnitOption> {
  const { data } = await apiRequest<UnitOption>(`${CATALOG_PATHS.units}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  invalidateCatalogCache("units")
  return data
}

export async function deleteUnit(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`${CATALOG_PATHS.units}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
  invalidateCatalogCache("units")
  return data
}

export type CategoryCreateBody = { name: string; parentId?: string | null }

export async function createCategory(body: CategoryCreateBody, idempotencyKey: string): Promise<CategoryOption> {
  const { data } = await apiRequest<CategoryOption>(CATALOG_PATHS.categories, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  invalidateCatalogCache("categories")
  return data
}

export async function updateCategory(id: string, patch: Partial<CategoryCreateBody>): Promise<CategoryOption> {
  const { data } = await apiRequest<CategoryOption>(`${CATALOG_PATHS.categories}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  invalidateCatalogCache("categories")
  return data
}

export async function deleteCategory(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`${CATALOG_PATHS.categories}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
  invalidateCatalogCache("categories")
  return data
}

export async function createBrand(body: { name: string }, idempotencyKey: string): Promise<BrandOption> {
  const { data } = await apiRequest<BrandOption>(CATALOG_PATHS.brands, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  invalidateCatalogCache("brands")
  return data
}

export async function updateBrand(id: string, patch: { name: string }): Promise<BrandOption> {
  const { data } = await apiRequest<BrandOption>(`${CATALOG_PATHS.brands}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  invalidateCatalogCache("brands")
  return data
}

export async function deleteBrand(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`${CATALOG_PATHS.brands}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
  invalidateCatalogCache("brands")
  return data
}

export type VatTypeCreateBody = {
  name: string
  /** Percentage as a decimal string: "15" or "15.00". Sent as text so it is never a float. */
  rate: string
  kind: "sale" | "purchase" | "both"
  note?: string
}

export async function createVatType(body: VatTypeCreateBody, idempotencyKey: string): Promise<VatTypeOption> {
  const { data } = await apiRequest<VatTypeOption>(CATALOG_PATHS.vatTypes, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  invalidateCatalogCache("vatTypes")
  return data
}

export async function updateVatType(id: string, patch: Partial<VatTypeCreateBody>): Promise<VatTypeOption> {
  const { data } = await apiRequest<VatTypeOption>(`${CATALOG_PATHS.vatTypes}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  invalidateCatalogCache("vatTypes")
  return data
}

export async function deleteVatType(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`${CATALOG_PATHS.vatTypes}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
  invalidateCatalogCache("vatTypes")
  return data
}

export type PriceChannelCreateBody = {
  code: string
  name: string
  note?: string
  isDefault?: boolean
}

/**
 * File a new shelf designation. There was no create call here while the price-channel screen was the
 * only reader of this list, which is how a screen ends up able to list a master it cannot add to.
 * The cache is dropped for the same reason as every other write: a product form opened straight
 * after this must be able to pick the channel that did not exist a second ago.
 */
export async function createPriceChannel(
  body: PriceChannelCreateBody,
  idempotencyKey: string,
): Promise<PriceChannelOption> {
  const { data } = await apiRequest<PriceChannelOption>(CATALOG_PATHS.priceChannels, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  invalidateCatalogCache("priceChannels")
  return data
}

/** Code and default-ness are not patchable: renaming the key would rewrite priced history. */
export async function updatePriceChannel(
  id: string,
  patch: { name?: string; note?: string; status?: "active" | "archived" },
): Promise<PriceChannelOption> {
  const { data } = await apiRequest<PriceChannelOption>(`${CATALOG_PATHS.priceChannels}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  invalidateCatalogCache("priceChannels")
  return data
}

export async function setDefaultPriceChannel(id: string): Promise<PriceChannelOption> {
  const { data } = await apiRequest<PriceChannelOption>(
    `${CATALOG_PATHS.priceChannels}/${encodeURIComponent(id)}/default`,
    { method: "POST", body: { isDefault: true }, headers: { "idempotency-key": `price-channel-default:${id}` } },
  )
  invalidateCatalogCache("priceChannels")
  return data
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

/**
 * What the picker is being used FOR. The server exposes the product form's own flags as
 * filters, so this maps onto those rather than onto a second list of "purposes" the
 * database does not know about.
 */
export type ProductPurpose = "sale" | "purchase" | "material" | "stock"

/** One row of the product list. `stock` is THIS branch's on-hand, in base units. */
export type ProductSummary = {
  id: string
  sku: string
  barcode: string | null
  name: string
  categoryId: string | null
  categoryName: string | null
  brandId: string | null
  brandName: string | null
  unitName: string | null
  price: string
  cost: string
  stock: string
  reorderPoint: string
  status: "active" | "archived"
  saleable: boolean
  purchasable: boolean
  rawMaterial: boolean
  createdAt: string
}

export type ProductUnitRow = {
  unitId: string
  unitName: string
  unitCode: string
  /** Base units in one of this pack, decimal string. */
  fraction: string
  barcode: string | null
  altBarcodes: string[]
  costPrice: string
}

export type ChannelPriceRow = { channelCode: string; unitId: string; price: string; discount: string }
export type ThresholdRow = { unitId: string; min: string; max: string | null; reorderAlert: string | null }

/** The full product, with its pack rows, channel prices and reorder thresholds. */
export type ProductDetail = ProductSummary & {
  nameAlt: string | null
  description: string | null
  unitId: string | null
  saleVatId: string | null
  purchaseVatId: string | null
  saleVatName: string | null
  saleVatRate: string | null
  purchaseVatName: string | null
  purchaseVatRate: string | null
  loyaltyMode: "default" | "fixed" | "none"
  loyaltyPoints: string
  units: ProductUnitRow[]
  channelPrices: ChannelPriceRow[]
  thresholds: ThresholdRow[]
}

export type ProductListParams = {
  q?: string
  categoryId?: string
  brandId?: string
  status?: "active" | "archived" | "all"
  saleable?: boolean
  purchasable?: boolean
  rawMaterial?: boolean
  limit?: number
  cursor?: string
}

export function listProducts(
  params: ProductListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<ProductSummary>> {
  const query = buildQuery({
    q: params.q,
    categoryId: params.categoryId,
    brandId: params.brandId,
    status: params.status,
    saleable: params.saleable,
    purchasable: params.purchasable,
    rawMaterial: params.rawMaterial,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<ProductSummary>(`/api/v1/products${query}`, { signal: options.signal })
}

/**
 * A picker's search, by purpose.
 *
 * The search term goes to the server (name, SKU and exact barcode all match at once) rather
 * than filtering a fetched page — a picker that only searched what it had already loaded is
 * the bug this whole migration exists to remove.
 */
export function searchProducts(
  input: { q?: string; purpose?: ProductPurpose; categoryId?: string; limit?: number },
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<ProductSummary>> {
  const purpose = input.purpose ?? "sale"
  return listProducts(
    {
      q: input.q || undefined,
      categoryId: input.categoryId,
      // Archived products are never offerable on a new document: they were retired because
      // the shop stopped trading them, and a picker that still lists them re-sells them.
      status: "active",
      saleable: purpose === "sale" ? true : undefined,
      purchasable: purpose === "purchase" ? true : undefined,
      rawMaterial: purpose === "material" ? true : undefined,
      limit: input.limit ?? 20,
    },
    options,
  )
}

export async function getProduct(id: string): Promise<ProductDetail> {
  const { data } = await apiRequest<ProductDetail>(`/api/v1/products/${encodeURIComponent(id)}`)
  return data
}

/** The product body: what a shop files. No stock, no branch, no total — those are derived. */
export type ProductUnitBody = {
  unitId: string
  /** Base units in one pack, decimal string, must be > 0. */
  fraction: string
  barcode?: string
  altBarcodes?: string[]
  costPrice?: string
}

export type ProductChannelPriceBody = { channelCode: string; unitId: string; price: string; discount?: string }
export type ProductThresholdBody = { unitId: string; min?: string; max?: string; reorderAlert?: string }

export type ProductCreateBody = {
  sku: string
  barcode?: string
  name: string
  nameAlt?: string
  description?: string
  categoryId?: string | null
  brandId?: string | null
  /** The base unit. Immutable once stock exists. */
  unitId?: string | null
  price: string
  cost: string
  reorderPoint?: string
  saleVatId?: string | null
  purchaseVatId?: string | null
  loyaltyMode?: "default" | "fixed" | "none"
  loyaltyPoints?: string
  status?: "active" | "archived"
  saleable?: boolean
  purchasable?: boolean
  rawMaterial?: boolean
  units?: ProductUnitBody[]
  channelPrices?: ProductChannelPriceBody[]
  thresholds?: ProductThresholdBody[]
}

export type ProductPatchBody = Partial<ProductCreateBody>

export async function createProduct(body: ProductCreateBody, idempotencyKey: string): Promise<ProductDetail> {
  const { data } = await apiRequest<ProductDetail>("/api/v1/products", {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}

export async function updateProduct(id: string, patch: ProductPatchBody): Promise<ProductDetail> {
  const { data } = await apiRequest<ProductDetail>(`/api/v1/products/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
  return data
}

/**
 * Retirement, not deletion.
 *
 * There is deliberately no DELETE: a product sits on past sale lines and past stock
 * movements, and removing the row would either orphan them or be refused by the FK. The
 * shop's word for "stop selling this" is archived, which keeps the history readable.
 */
export function archiveProduct(id: string): Promise<ProductDetail> {
  return updateProduct(id, { status: "archived" })
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export type CustomerSummary = {
  id: string
  name: string
  phone: string | null
  loyaltyPoints: number
  /** Money owed to the shop, as the database holds it: a decimal string. */
  due: string
  creditLimit: string
}

/**
 * Customer search.
 *
 * The endpoint REQUIRES a term (`q`, 1–60 characters) and caps the page at 10: there is no
 * unbounded "all customers" read, because a shop with two years of walk-ins has more of them
 * than any list screen can page sensibly. A caller with nothing typed gets nothing, which is
 * the honest answer rather than a fabricated empty register.
 */
export function searchCustomers(
  input: { q: string; limit?: number },
  options: { signal?: AbortSignal } = {},
): Promise<CustomerSummary[]> {
  const term = input.q.trim()
  if (!term) return Promise.resolve([])
  return apiRequest<CustomerSummary[]>(
    `/api/v1/customers${buildQuery({ q: term, limit: input.limit ?? 10 })}`,
    { signal: options.signal },
  ).then((result) => result.data)
}

export type CustomerCreateBody = { name: string; phone?: string; email?: string }

export async function createCustomer(body: CustomerCreateBody, idempotencyKey: string): Promise<CustomerSummary> {
  const { data } = await apiRequest<CustomerSummary>("/api/v1/customers", {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Read hooks
//
// Every one of these reports its own failure. A picker that swallowed a 403 into an empty
// list would look like "this shop has no VAT types" and send an operator to create a
// duplicate of one they cannot see.
// ---------------------------------------------------------------------------

export type CatalogList<T> = {
  rows: T[]
  loading: boolean
  error: string | null
  reload: () => void
}

/**
 * One reference table, loaded once per mount.
 *
 * The loader is held in a ref for the same reason `useServerPage` does it: callers pass an
 * inline arrow, and depending on its identity would refetch on every render.
 */
export function useCatalogList<T>(load: () => Promise<T[]>): CatalogList<T> {
  const loadRef = React.useRef(load)

  const [rows, setRows] = React.useState<T[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [token, setToken] = React.useState(0)

  // The ref is refreshed in its own effect rather than while rendering: a write during render
  // is a write React may throw away with the render it belongs to. Declared before the fetch
  // effect so it always runs first for the same commit, which is what makes the fetcher below
  // the current one and never a render behind.
  React.useEffect(() => {
    loadRef.current = load
  })

  React.useEffect(() => {
    let cancelled = false
    loadRef
      .current()
      .then((data) => {
        if (cancelled) return
        setRows(data)
        setError(null)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setRows([])
        setError(cause instanceof Error ? cause.message : "This list could not be read.")
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  // The button that asks again is the only place that flips back to "loading": setting it in
  // the effect above would be a synchronous state write during the commit, which cascades a
  // second render for a value the caller's own click already implies.
  const reload = React.useCallback(() => {
    setLoading(true)
    setError(null)
    setToken((value) => value + 1)
  }, [])
  return { rows, loading, error, reload }
}

export function useUnits(): CatalogList<UnitOption> {
  return useCatalogList(listUnits)
}

export function useCategories(): CatalogList<CategoryOption> {
  return useCatalogList(listCategories)
}

export function useBrands(): CatalogList<BrandOption> {
  return useCatalogList(listBrands)
}

export function useVatTypes(): CatalogList<VatTypeOption> {
  return useCatalogList(listVatTypes)
}

export function usePriceChannels(): CatalogList<PriceChannelOption> {
  return useCatalogList(listPriceChannels)
}

/**
 * Products by id, for the line editors that must price and unit a row they did not fetch.
 *
 * WHY A LOOKUP AND NOT A LIST: a document line already holds a `productId`; the only thing
 * missing is that product's pack rows and its price. Fetching the whole catalogue to answer
 * that would be the "load a table to draw a form" cost AGENTS.md forbids. So each unknown id
 * is fetched once (`GET /products/:id`), remembered for the life of the editor, and a
 * product whose read failed stays absent — the row then shows "—" rather than a price
 * invented locally.
 */
export function useProductLookup(): {
  find: (id: string | undefined) => ProductDetail | undefined
  loading: boolean
} {
  const [byId, setById] = React.useState<Record<string, ProductDetail>>({})
  const inflight = React.useRef(new Set<string>())
  const [loading, setLoading] = React.useState(false)

  const find = React.useCallback(
    (id: string | undefined) => {
      if (!id) return undefined
      const hit = byId[id]
      if (hit) return hit
      if (!inflight.current.has(id)) {
        inflight.current.add(id)
        setLoading(true)
        getProduct(id)
          .then((product) => setById((current) => ({ ...current, [product.id]: product })))
          .catch(() => {
            // Deliberately quiet: a refused read is already reported by the form's own
            // submit path, and a second banner per line would bury it.
          })
          .finally(() => {
            setLoading(false)
          })
      }
      return undefined
    },
    [byId],
  )

  return { find, loading }
}
