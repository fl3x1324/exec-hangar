import { createServerFn } from '@tanstack/react-start'
import { setResponseHeaders } from '@tanstack/react-start/server'
import { CATEGORIES, type CategoryId } from '#/core/catalogue'
import { bank, currentBanker, endBankerSession, requireBanker, startBankerSession, type Banker } from '#/server/bank.server'
import type { Entry, EntryKind, Location } from '#/server/bankStore'
import {
  ASSET_PREFIX,
  catalogueEntry,
  catalogueMeta,
  searchCatalogue,
  toItem,
  type CatalogueItem,
  type CatalogueMeta,
} from '#/server/catalogue.server'

/**
 * Org bank server functions. Reading the bank is open to anyone with the link
 * (like the timer); every write checks the banker session in its own handler,
 * because server functions are reachable endpoints whatever page calls them.
 */

export type { CatalogueItem, Entry, EntryKind, Location }

export interface Holding {
  item: CatalogueItem
  total: number
  /** One row per location and quality, highest quality first. */
  byLocation: { locationId: string; quality: number; quantity: number }[]
}

export interface BankView {
  catalogue: CatalogueMeta | null
  locations: Location[]
  holdings: Holding[]
  recent: Entry[]
  banker: Banker | null
}

const CATEGORY_IDS = new Set<string>(CATEGORIES.map((c) => c.id))
const KINDS = new Set<EntryKind>(['deposit', 'withdrawal', 'correction'])
const str = (v: unknown, max: number) => String(v ?? '').slice(0, max)
const noStore = () => setResponseHeaders(new Headers({ 'cache-control': 'no-store' }))

/** Catalogue data for an item, or a plain stand-in when it's no longer in the catalogue. */
function itemFor(id: string, name: string, unit: 'scu' | 'pcs'): CatalogueItem {
  const e = catalogueEntry(id)
  if (e) return toItem(e)
  const other = CATEGORIES.find((c) => c.id === 'other')!
  return { id, name, kind: 'item', category: 'other', unit, manufacturer: null, size: null, grade: null, img: `${ASSET_PREFIX}icons/${other.icon}`, icon: true }
}

export const getBankView = createServerFn({ method: 'GET' }).handler(async (): Promise<BankView> => {
  noStore()
  const store = bank()
  const byItem = new Map<string, Holding>()
  for (const b of store.balances()) {
    let h = byItem.get(b.itemId)
    if (!h) byItem.set(b.itemId, (h = { item: itemFor(b.itemId, b.itemName, b.unit), total: 0, byLocation: [] }))
    h.total = Math.round((h.total + b.quantity) * 100) / 100
    h.byLocation.push({ locationId: b.locationId, quality: b.quality, quantity: b.quantity })
  }
  return {
    catalogue: catalogueMeta(),
    locations: store.listLocations(),
    holdings: [...byItem.values()],
    recent: store.history({ limit: 25 }),
    banker: await currentBanker(),
  }
})

export const searchItems = createServerFn({ method: 'GET' })
  .validator((d: { q?: string; category?: string | null }) => ({
    q: str(d.q, 100),
    category: d.category && CATEGORY_IDS.has(d.category) ? (d.category as CategoryId) : null,
  }))
  .handler(async ({ data }) => searchCatalogue(data.q, data.category, 60))

export const getHistory = createServerFn({ method: 'GET' })
  .validator((d: { itemId?: string; locationId?: string; before?: number }) => ({
    itemId: d.itemId ? str(d.itemId, 200) : undefined,
    locationId: d.locationId ? str(d.locationId, 64) : undefined,
    before: Number.isFinite(d.before) ? Number(d.before) : undefined,
  }))
  .handler(async ({ data }) => {
    noStore()
    return bank().history({ ...data, limit: 50 })
  })

// Slows token guessing (tokens are 192-bit random, so this is belt and braces).
let lastFailure = 0

export const bankSignIn = createServerFn({ method: 'POST' })
  .validator((d: { token: string }) => ({ token: str(d.token, 200) }))
  .handler(async ({ data }) => {
    const wait = Math.max(0, lastFailure + 1_000 - Date.now())
    if (wait) await Bun.sleep(wait)
    const banker = await startBankerSession(data.token)
    if (!banker) {
      lastFailure = Date.now()
      await Bun.sleep(500)
      return { ok: false as const }
    }
    return { ok: true as const, name: banker.name }
  })

export const bankSignOut = createServerFn({ method: 'POST' }).handler(async () => {
  endBankerSession()
  return { ok: true }
})

export const recordEntry = createServerFn({ method: 'POST' })
  .validator((d: { kind: EntryKind; itemId: string; locationId: string; quantity: number; quality?: number | string | null; note?: string }) => {
    if (!KINDS.has(d.kind)) throw new Error('Unknown entry type.')
    return {
      kind: d.kind,
      itemId: str(d.itemId, 200),
      locationId: str(d.locationId, 64),
      quantity: Number(d.quantity),
      // Empty → 500; the store validates the range.
      quality: d.quality == null ? null : str(d.quality, 10),
      note: str(d.note, 500),
    }
  })
  .handler(async ({ data }) => {
    const banker = await requireBanker()
    const store = bank()
    // Name and unit come from the catalogue (or, for items dropped from it, from their own history).
    const known = catalogueEntry(data.itemId)
    const past = known ? null : store.history({ itemId: data.itemId, limit: 1 })[0]
    if (!known && !past) throw new Error('Unknown item. Pick it from the catalogue.')
    const entry = store.record({
      ...data,
      itemName: known?.name ?? past!.itemName,
      unit: known?.unit ?? past!.unit,
      bankerId: banker.id,
      bankerName: banker.name,
    })
    return { entry }
  })

export const voidEntry = createServerFn({ method: 'POST' })
  .validator((d: { id: number; reason?: string }) => ({ id: Number(d.id), reason: str(d.reason, 200) }))
  .handler(async ({ data }) => {
    const banker = await requireBanker()
    return bank().voidEntry(data.id, banker.name, data.reason)
  })

export const addLocation = createServerFn({ method: 'POST' })
  .validator((d: { name: string; system?: string }) => ({ name: str(d.name, 100), system: str(d.system, 50) }))
  .handler(async ({ data }) => {
    await requireBanker()
    return bank().addLocation(data)
  })

export const removeLocation = createServerFn({ method: 'POST' })
  .validator((d: { id: string }) => ({ id: str(d.id, 64) }))
  .handler(async ({ data }) => {
    await requireBanker()
    bank().removeLocation(data.id)
    return { ok: true }
  })
