"use client"

// One keyset page at a time, driven by the server.
//
// WHY A CURSOR STACK AND NOT A PAGE NUMBER
//   The lists here sit on tables with millions of rows. `LIMIT 20 OFFSET 400000` makes
//   Postgres walk and discard 400,000 rows to answer page 20,000 — the screen gets slower
//   the longer the shop trades, which is exactly backwards. A keyset cursor says "the last
//   row I saw", so page N costs the same as page 1. The price is that a cursor only points
//   FORWARD, so "previous" is served by remembering the cursors already walked: the stack
//   below is that memory. It is per-screen state, not a URL, because a cursor is a claim
//   about a row that a filter change can invalidate.
//
// WHY THE FETCHER IS HELD IN A REF
//   Callers pass an inline arrow. Depending on its identity would refetch on every render,
//   so the effect depends on the parameters only and reads the current fetcher through a
//   ref. A fetcher that closes over stale state is a real hazard; the ref is updated on
//   every render, so the one used is always the latest.
//
// WHY AN ABORT CONTROLLER PER RUN
//   Typing in a search box fires a request per keystroke burst. Without aborting the
//   previous one, a slow early answer can land after a fast later one and the grid shows
//   results for a query the operator has already replaced. Aborting makes the last
//   keystroke the only one that can win.

import * as React from "react"
import { ApiClientError, type CursorPage } from "./client"

export type PageParams = {
  cursor?: string
  limit: number
  /** The search box, already debounced. */
  q?: string
  /** A column the endpoint can order by, e.g. `name`. */
  sort?: string
  dir?: "asc" | "desc"
  /** Endpoint-specific filters, e.g. `{ status: "pending" }`. */
  filters?: Record<string, string>
}

export type PageFetcher<T> = (params: PageParams) => Promise<CursorPage<T>>

export type ServerPageOptions = {
  pageSize?: number
  /** Raw search text; debounced inside. */
  search?: string
  sort?: { key: string; dir: "asc" | "desc" } | null
  filters?: Record<string, string>
  /** False holds the first request back until the screen has what it needs (e.g. a branch). */
  enabled?: boolean
  /** Milliseconds of quiet before a keystroke becomes a request. */
  debounceMs?: number
  /**
   * An external "this data changed" signal. A create or edit dialog lives OUTSIDE this hook,
   * so it cannot call `reload()`; bumping this key refetches the page it is currently on
   * without throwing away the cursor stack the way a remount would.
   */
  reloadKey?: string | number
}

export type ServerPageState<T> = {
  rows: T[]
  loading: boolean
  /** The server's own refusal, so the screen can show its words rather than a shrug. */
  error: ApiClientError | null
  /** 1-based. Page numbers are a UI convenience; the cursor is the truth. */
  page: number
  hasNext: boolean
  hasPrev: boolean
  goNext: () => void
  goPrev: () => void
  /** Refetch the current page — after a create, an edit or a delete. */
  reload: () => void
}

const DEFAULT_PAGE_SIZE = 20
const DEFAULT_DEBOUNCE = 300

export function useServerPage<T>(fetcher: PageFetcher<T>, options: ServerPageOptions = {}): ServerPageState<T> {
  const { pageSize = DEFAULT_PAGE_SIZE, search = "", sort = null, filters, enabled = true, debounceMs = DEFAULT_DEBOUNCE, reloadKey = 0 } = options

  const fetcherRef = React.useRef(fetcher)
  fetcherRef.current = fetcher

  // The stack of cursors walked so far. `cursors[0]` is `undefined` — page one has no
  // cursor — and the last entry is the page being shown.
  const [cursors, setCursors] = React.useState<(string | undefined)[]>([undefined])
  const [rows, setRows] = React.useState<T[]>([])
  const [nextCursor, setNextCursor] = React.useState<string | null>(null)
  const [hasMore, setHasMore] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<ApiClientError | null>(null)
  const [reloadToken, setReloadToken] = React.useState(0)

  const [debouncedSearch, setDebouncedSearch] = React.useState(search)
  React.useEffect(() => {
    if (search === debouncedSearch) return
    // A cleared box should not wait: an operator who deleted their query wants the list
    // back now, and 300ms of an empty screen reads as a bug.
    if (search === "") {
      setDebouncedSearch("")
      return
    }
    const timer = setTimeout(() => setDebouncedSearch(search), debounceMs)
    return () => clearTimeout(timer)
  }, [search, debouncedSearch, debounceMs])

  // Filters arrive as an object literal from the caller, so their identity changes every
  // render. The key is what actually decides whether to refetch.
  const filterKey = JSON.stringify(filters ?? {})
  const filtersRef = React.useRef(filters)
  filtersRef.current = filters

  const sortKey = sort ? `${sort.key}:${sort.dir}` : ""

  // Any change to what is being asked for invalidates the cursor stack: a cursor names a
  // row in a particular ordering, and reusing it under a different sort or filter skips or
  // repeats rows. Reset to page one rather than pretend the old position still means
  // something.
  const signature = `${debouncedSearch}|${sortKey}|${filterKey}|${pageSize}`
  const lastSignature = React.useRef(signature)
  React.useEffect(() => {
    if (lastSignature.current === signature) return
    lastSignature.current = signature
    setCursors([undefined])
  }, [signature])

  const cursor = cursors[cursors.length - 1]
  const page = cursors.length

  React.useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let cancelled = false

    setLoading(true)
    setError(null)

    fetcherRef
      .current({
        cursor,
        limit: pageSize,
        q: debouncedSearch || undefined,
        sort: sort?.key,
        dir: sort?.dir,
        filters: filtersRef.current,
      })
      .then((result) => {
        if (cancelled) return
        // A route that answers `{ data: { rows, hasMore, nextCursor } }` instead of `{ data: [...], meta }`
        // arrives here as an object wearing the row list's type. The type-checker is happy, the first paint is
        // happy (it shows the empty initial state), and then the table dies on `rows.map` one frame later —
        // which is a white screen where this repository's own rule says the operator reads a sentence. The
        // envelope is checked on the server by `npm run verify:lists`; this is the seat belt for the case that
        // check has not been run against yet.
        const rows = Array.isArray(result?.rows) ? result.rows : null
        if (rows === null) {
          setError(
            new ApiClientError({
              code: 'MALFORMED_PAGE',
              message: 'That list came back in a shape this table cannot show, so nothing is displayed rather than something wrong.',
              retryable: false,
            }),
          )
          setRows([])
          setNextCursor(null)
          setHasMore(false)
          setLoading(false)
          return
        }
        // A page that came back empty because the last row on it was just deleted is not
        // an error and not an empty list: step back one page rather than showing "nothing
        // here" over a table that has 400 rows.
        if (rows.length === 0 && page > 1) {
          setCursors((stack) => stack.slice(0, -1))
          return
        }
        setRows(rows)
        setNextCursor(result.nextCursor)
        setHasMore(result.hasMore)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled || controller.signal.aborted) return
        // The screen must be able to tell "the server said no" from "there is nothing".
        setError(
          cause instanceof ApiClientError
            ? cause
            : new ApiClientError({
                code: 'UNEXPECTED',
                message: cause instanceof Error ? cause.message : 'The list could not be read.',
                retryable: true,
              }),
        )
        setRows([])
        setNextCursor(null)
        setHasMore(false)
        setLoading(false)
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, cursor, page, pageSize, debouncedSearch, sortKey, filterKey, reloadToken, reloadKey])

  const goNext = React.useCallback(() => {
    if (!hasMore || !nextCursor) return
    setCursors((stack) => [...stack, nextCursor])
  }, [hasMore, nextCursor])

  const goPrev = React.useCallback(() => {
    setCursors((stack) => (stack.length > 1 ? stack.slice(0, -1) : stack))
  }, [])

  const reload = React.useCallback(() => setReloadToken((token) => token + 1), [])

  return {
    rows,
    loading,
    error,
    page,
    hasNext: hasMore,
    hasPrev: page > 1,
    goNext,
    goPrev,
    reload,
  }
}
