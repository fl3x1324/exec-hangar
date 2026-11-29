import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { matchesQuery, type Catalogue, type CatalogueEntry, type CategoryId } from '#/core/catalogue'
import { dataDir } from './store.server'

/**
 * The item catalogue built by `bun run catalogue` into <DATA_DIR>/catalogue.
 * Reloaded automatically when catalogue.json changes (copy a new one in after a patch).
 */
export const catalogueDir = () => join(dataDir(), 'catalogue')
export const ASSET_PREFIX = '/bank-assets/'

/** What the browser needs about an item. */
export interface CatalogueItem {
  id: string
  name: string
  kind: CatalogueEntry['kind']
  category: CategoryId
  unit: CatalogueEntry['unit']
  manufacturer: string | null
  size: number | null
  grade: string | null
  /** URL of the image (wiki thumbnail or game icon). */
  img: string
  /** True for game/category icons (white pictograms), false for photos. */
  icon: boolean
}

export interface CatalogueMeta {
  gameBuild: string | null
  wikiVersion: string | null
  generatedAt: string
  categories: { id: CategoryId; label: string; icon: string }[]
}

let cache: { mtimeMs: number; catalogue: Catalogue; byId: Map<string, CatalogueEntry> } | null = null

function load() {
  const file = join(catalogueDir(), 'catalogue.json')
  let mtimeMs: number
  try {
    mtimeMs = statSync(file).mtimeMs
  } catch {
    return null
  }
  if (cache?.mtimeMs !== mtimeMs) {
    const catalogue = JSON.parse(readFileSync(file, 'utf8')) as Catalogue
    cache = { mtimeMs, catalogue, byId: new Map(catalogue.items.map((e) => [e.id, e])) }
  }
  return cache
}

export const toItem = (e: CatalogueEntry): CatalogueItem => ({
  id: e.id,
  name: e.name,
  kind: e.kind,
  category: e.category,
  unit: e.unit,
  manufacturer: e.manufacturer,
  size: e.size,
  grade: e.grade,
  img: ASSET_PREFIX + e.image.path,
  icon: e.image.source !== 'wiki',
})

export function catalogueMeta(): CatalogueMeta | null {
  const c = load()?.catalogue
  if (!c) return null
  return {
    gameBuild: c.gameBuild,
    wikiVersion: c.wikiVersion,
    generatedAt: c.generatedAt,
    categories: c.categories.map((x) => ({ id: x.id, label: x.label, icon: ASSET_PREFIX + x.iconPath })),
  }
}

export function catalogueEntry(id: string): CatalogueEntry | null {
  return load()?.byId.get(id) ?? null
}

/** Name-first search: exact/prefix name matches rank above other matches. */
export function searchCatalogue(query: string, category: CategoryId | null, limit = 60): CatalogueItem[] {
  const c = load()?.catalogue
  if (!c) return []
  const q = query.trim().toLowerCase()
  const hits = c.items.filter((e) => (!category || e.category === category) && matchesQuery(e, q))
  if (q) {
    const rank = (e: CatalogueEntry) => {
      const n = e.name.toLowerCase()
      return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3
    }
    hits.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
  }
  return hits.slice(0, limit).map(toItem)
}
