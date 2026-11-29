/**
 * Builds the offline storage finder: a single Windows .exe that scans the
 * player's Game.log + logbackups for storage moves (see src/core/storageLog.ts).
 *
 * Embeds the data pack in finder/data/ (committed, so CI can build without a
 * game install):
 *   names.dat   item names/categories from the bank catalogue (Star Citizen Wiki),
 *               plus the game's own item and place names (Data.p4k global.ini)
 *   images.dat  small WebP thumbnails of every catalogue image + category icons
 *
 *   bun scripts/build-finder.ts [version]          → dist-finder/sc-storage-finder.exe
 *   bun scripts/build-finder.ts --data [--game <LIVE folder>] [--catalogue data/catalogue]
 *                                                  refresh finder/data only (after a patch)
 *
 * --data needs `bun run catalogue` first and a local game install (for
 * global.ini). Thumbnails are cached in <catalogue>/thumb96/.
 */
import { $ } from 'bun'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { NameTable } from '../src/core/gameNames'
import { P4k } from './catalogue/p4k'

const THUMB = 96
const ROOT = join(import.meta.dir, '..')
const GEN = join(ROOT, 'finder', 'data')
const OUT = join(ROOT, 'dist-finder', 'sc-storage-finder.exe')
const DEFAULT_GAME_DIRS = [
  '/mnt/c/Program Files/Roberts Space Industries/StarCitizen/LIVE',
  'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE',
]

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: 'string' },
    catalogue: { type: 'string', default: join(ROOT, 'data', 'catalogue') },
    data: { type: 'boolean', default: false },
  },
})
const log = (...a: unknown[]) => console.log('[finder]', ...a)

if (!opts.data) {
  const version = positionals[0] ?? 'dev'
  if (!existsSync(join(GEN, 'names.dat'))) throw new Error('finder/data is missing: run `bun run finder:data` first.')
  const flags = ['--compile', '--target=bun-windows-x64', '--asset-naming=[name].[ext]', `--define=FINDER_VERSION=${JSON.stringify(version)}`]
  if (process.platform === 'win32') {
    // Bun can only write .exe file details when compiling on Windows.
    const numeric = /^\d+$/.test(version) ? `1.0.0.${version}` : '0.0.0.0'
    flags.push('--windows-title=Storage Finder', '--windows-description=Star Citizen storage finder (unofficial)', `--windows-version=${numeric}`)
  }
  await $`bun build ${flags} ${join(ROOT, 'finder', 'main.ts')} ${join(GEN, 'names.dat')} ${join(GEN, 'images.dat')} --outfile ${OUT}`
  log(`built ${OUT} (version ${version})`)
  process.exit(0)
}

interface CatalogueFile {
  gameBuild: string
  categories: { id: string; label: string; iconPath: string }[]
  items: { id: string; kind: string; name: string; category: string; image: { path: string } | null }[]
}

const catDir = opts.catalogue!
const catalogue = (await Bun.file(join(catDir, 'catalogue.json')).json()) as CatalogueFile

// ---- images: one pack, each catalogue image once ----
const sharp = (await import('sharp')).default
const thumbDir = join(catDir, `thumb${THUMB}`)
mkdirSync(thumbDir, { recursive: true })
const imageIndex = new Map<string, number>()
const chunks: Uint8Array[] = []
const images: [number, number, string][] = []
let offset = 0

async function addImage(path: string): Promise<number> {
  const known = imageIndex.get(path)
  if (known !== undefined) return known
  const src = join(catDir, path)
  if (!existsSync(src)) return -1
  let bytes: Uint8Array
  let type: string
  if (path.endsWith('.svg')) {
    bytes = new Uint8Array(await Bun.file(src).arrayBuffer())
    type = 'image/svg+xml'
  } else {
    const thumb = join(thumbDir, path.replace(/^img\//, '').replace(/\.\w+$/, '.webp'))
    if (!existsSync(thumb) || statSync(thumb).mtimeMs < statSync(src).mtimeMs)
      await sharp(src).resize(THUMB, THUMB, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 70, alphaQuality: 80 }).toFile(thumb)
    bytes = new Uint8Array(await Bun.file(thumb).arrayBuffer())
    type = 'image/webp'
  }
  const i = images.length
  images.push([offset, bytes.length, type])
  chunks.push(bytes)
  offset += bytes.length
  imageIndex.set(path, i)
  return i
}

const table: NameTable = { items: {}, itemText: {}, places: {}, categories: {}, gameBuild: catalogue.gameBuild }
for (const c of catalogue.categories) table.categories[c.id] = [c.label, await addImage(c.iconPath)]
let n = 0
for (const it of catalogue.items) {
  if (it.kind !== 'item') continue // commodities are keyed by name, not class; the game text covers them
  const img = it.image ? await addImage(it.image.path) : -1
  table.items[it.id.toLowerCase()] = [it.name, it.category, img >= 0 ? img : (table.categories[it.category]?.[1] ?? -1)]
  if (++n % 1000 === 0) log(`thumbnails: ${n} items`)
}
log(`${images.length} images, ${(offset / 1e6).toFixed(1)} MB`)

// ---- game text: item and place names from global.ini ----
const gameDir = opts.game ?? process.env.SC_GAME_DIR ?? DEFAULT_GAME_DIRS.find((d) => existsSync(join(d, 'Data.p4k')))
if (!gameDir) throw new Error('Star Citizen install not found: pass --game <LIVE folder>')
const p4k = new P4k(join(gameDir, 'Data.p4k'))
const ini = new TextDecoder().decode(p4k.extract('Data/Localization/english/global.ini')).replace(/^\uFEFF/, '')
p4k.close()
const PLACE = /^(rr_|stanton|pyro|nyx|delamar|outpost|grim|collector|asteroid|mission_location_)/
for (const line of ini.split(/\r?\n/)) {
  const eq = line.indexOf('=')
  if (eq <= 0) continue
  const key = line.slice(0, eq).replace(/,P$/i, '').toLowerCase()
  const value = line.slice(eq + 1).trim()
  if (!value || value.length > 90 || value.includes('\\n') || /(_desc|desc|_short)$/.test(key)) continue
  if (key.startsWith('item_name')) table.itemText[key.slice(9).replace(/^_/, '')] = value
  else if (key.startsWith('items_commodities_')) table.itemText[`commodity:${key.slice(18)}`] = value
  else if (PLACE.test(key) && !key.includes('_desc')) table.places[key] = value
}
log(`game text: ${Object.keys(table.itemText).length} item names, ${Object.keys(table.places).length} place names`)

mkdirSync(GEN, { recursive: true })
await Bun.write(join(GEN, 'names.dat'), JSON.stringify({ ...table, images }))
await Bun.write(join(GEN, 'images.dat'), new Blob(chunks as BlobPart[]))
log(`wrote ${GEN} (game build ${table.gameBuild}); commit it, then \`bun run finder:build\``)
