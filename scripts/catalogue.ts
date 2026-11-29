/**
 * Builds the org-bank item catalogue into data/catalogue/:
 *
 *   catalogue.json   items + commodities with bank category and image path
 *   icons/*.svg      in-game inventory icons (commodities, category filters) from Data.p4k
 *   img/*.webp       item thumbnails cached from the Star Citizen Wiki
 *   raw/*.json       raw wiki API responses (reused with --cached)
 *
 *   bun run catalogue                       # full run (wiki fetch ~1 min, thumbnails ~10-20 min first time)
 *   bun run catalogue --cached --no-images  # rebuild from cached wiki data, skip thumbnail downloads
 *
 * Options: --game <LIVE folder> (or SC_GAME_DIR), --out <dir>, --thumb-width <px>,
 * --cached, --no-images. Rerun after each patch; downloaded thumbnails are kept.
 * Wiki data: https://api.star-citizen.wiki (please keep the attribution).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { P4k } from './catalogue/p4k'
import {
  buildCatalogue,
  CATEGORIES,
  ICON_DIR,
  IMAGE_DIR,
  pickWikiImage,
  type CatalogueEntry,
  type WikiCommodity,
  type WikiItem,
} from '../src/core/catalogue'

const WIKI_API = 'https://api.star-citizen.wiki/api'
const USER_AGENT = 'exec-hangars-catalogue/1.0 (Star Citizen org bank tool)'
const GAME_ICON_DIR = 'Data/UI/Textures/Vector/General/Items/'
const DEFAULT_GAME_DIRS = [
  '/mnt/c/Program Files/Roberts Space Industries/StarCitizen/LIVE',
  'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE',
]

const { values: opts } = parseArgs({
  options: {
    game: { type: 'string' },
    out: { type: 'string', default: join(import.meta.dir, '..', 'data', 'catalogue') },
    'thumb-width': { type: 'string', default: '256' },
    cached: { type: 'boolean', default: false },
    'no-images': { type: 'boolean', default: false },
  },
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = (...a: unknown[]) => console.log('[catalogue]', ...a)

async function fetchWithRetry(url: string, accept: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept } })
    if (res.ok || (res.status < 500 && res.status !== 429) || attempt >= 4) return res
    await sleep(2000 * attempt)
  }
}

async function fetchAllPages<T>(endpoint: string): Promise<{ data: T[]; first: unknown }> {
  const data: T[] = []
  let first: unknown
  for (let page = 1; ; page++) {
    const url = `${WIKI_API}/${endpoint}?page%5Bsize%5D=200&page%5Bnumber%5D=${page}`
    const res = await fetchWithRetry(url, 'application/json')
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
    const body = (await res.json()) as { data: T[]; meta?: { last_page?: number } }
    data.push(...body.data)
    first ??= body.data[0]
    const last = body.meta?.last_page ?? page
    if (page === 1 || page % 10 === 0 || page >= last) log(`${endpoint}: page ${page}/${last}`)
    if (page >= last || body.data.length === 0) return { data, first }
    await sleep(1000) // be polite: one page per second
  }
}

async function wikiData(outDir: string): Promise<{ items: WikiItem[]; commodities: WikiCommodity[] }> {
  const rawDir = join(outDir, 'raw')
  const itemsFile = join(rawDir, 'wiki-items.json')
  const commoditiesFile = join(rawDir, 'wiki-commodities.json')
  if (opts.cached && existsSync(itemsFile) && existsSync(commoditiesFile)) {
    log('using cached wiki data')
    return { items: JSON.parse(readFileSync(itemsFile, 'utf8')), commodities: JSON.parse(readFileSync(commoditiesFile, 'utf8')) }
  }
  mkdirSync(rawDir, { recursive: true })
  const items = (await fetchAllPages<WikiItem>('items')).data
  const commodities = (await fetchAllPages<WikiCommodity>('commodities')).data
  writeFileSync(itemsFile, JSON.stringify(items))
  writeFileSync(commoditiesFile, JSON.stringify(commodities))
  return { items, commodities }
}

function wikiVersionOf(items: WikiItem[]): string | null {
  const v = (items[0] as unknown as { version?: unknown })?.version
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && 'code' in v) return String((v as { code: unknown }).code)
  return null
}

function findGameDir(): string {
  const dir = opts.game ?? process.env.SC_GAME_DIR ?? DEFAULT_GAME_DIRS.find((d) => existsSync(join(d, 'Data.p4k')))
  if (!dir || !existsSync(join(dir, 'Data.p4k')))
    throw new Error('Star Citizen LIVE folder with Data.p4k not found. Pass --game <folder> or set SC_GAME_DIR.')
  return dir
}

function gameBuildOf(gameDir: string): string | null {
  try {
    const d = JSON.parse(readFileSync(join(gameDir, 'build_manifest.id'), 'utf8')).Data
    return `${d.Version} (${d.RequestedP4ChangeNum})`
  } catch {
    return null
  }
}

/** Extracts the in-game inventory icons (SVG) into <out>/icons and returns their basenames. */
function extractGameIcons(gameDir: string, outDir: string): string[] {
  const p4k = new P4k(join(gameDir, 'Data.p4k'))
  try {
    const dir = join(outDir, ICON_DIR)
    mkdirSync(dir, { recursive: true })
    const names: string[] = []
    for (const e of p4k.list(GAME_ICON_DIR)) {
      const base = e.name.slice(GAME_ICON_DIR.length)
      if (base.includes('/') || !base.toLowerCase().endsWith('.svg')) continue
      writeFileSync(join(dir, base), p4k.extract(e.name))
      names.push(base)
    }
    log(`extracted ${names.length} game icons from Data.p4k (${p4k.entries.size} entries)`)
    return names
  } finally {
    p4k.close()
  }
}

const IMAGE_TYPES = new Set(['image/webp', 'image/png', 'image/jpeg'])
/** Originals from hosts without thumbnails can be tens of MB; skip anything bigger. */
const MAX_DOWNLOAD_BYTES = 8_000_000
const MANIFEST = '.optimized.json'

/** Resizes to fit thumbWidth² and re-encodes as lossy WebP (keeps transparency). */
const optimize = (bytes: Uint8Array, width: number) =>
  sharp(bytes)
    .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, alphaQuality: 90, effort: 5 })
    .toBuffer()

/**
 * Image cache in <out>/img: every file is `<stem>.webp`, optimized with the
 * current settings (tracked in .optimized.json). Older or foreign files are
 * re-encoded in place; partial and unreadable files are dropped.
 */
async function prepareImageCache(dir: string, width: number): Promise<Map<string, string>> {
  mkdirSync(dir, { recursive: true })
  const spec = `w${width}-q80`
  let manifest: { spec: string; files: string[] } = { spec, files: [] }
  try {
    const m = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8'))
    if (m.spec === spec) manifest = m
  } catch {
    // first run or settings changed: everything gets re-encoded
  }
  const done = new Set(manifest.files)
  const cached = new Map<string, string>()
  const files = readdirSync(dir).filter((f) => f !== MANIFEST)
  let recoded = 0
  let saved = 0
  for (const f of files) {
    const path = join(dir, f)
    const stem = f.replace(/\.[^.]+$/, '')
    if (f.endsWith('.part')) {
      unlinkSync(path)
      continue
    }
    if (done.has(f)) {
      cached.set(stem, f)
      continue
    }
    try {
      const before = statSync(path).size
      const out = await optimize(readFileSync(path), width)
      unlinkSync(path)
      writeFileSync(join(dir, `${stem}.webp`), out)
      cached.set(stem, `${stem}.webp`)
      done.add(`${stem}.webp`)
      saved += before - out.length
      if (++recoded % 500 === 0) log(`re-encoding cached images: ${recoded}`)
    } catch {
      unlinkSync(path)
    }
  }
  if (recoded) log(`re-encoded ${recoded} cached images (saved ${Math.round(saved / 1e6)} MB)`)
  writeFileSync(join(dir, MANIFEST), JSON.stringify({ spec, files: [...done] }))
  return cached
}

function addToManifest(dir: string, file: string) {
  const m = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8'))
  m.files.push(file)
  writeFileSync(join(dir, MANIFEST), JSON.stringify(m))
}

const fallbackToCategory = (e: CatalogueEntry) => {
  e.image = { path: `${ICON_DIR}/${CATEGORIES.find((c) => c.id === e.category)!.icon}`, source: 'category' }
}

/**
 * Downloads wiki images that aren't cached yet (a few at a time), optimizes
 * them, and falls back to the category icon when nothing can be fetched.
 */
async function downloadImages(entries: CatalogueEntry[], outDir: string, sources: Map<string, string[]>, width: number) {
  const dir = join(outDir, IMAGE_DIR)
  const cached = await prepareImageCache(dir, width)
  const todo = entries.filter((e) => e.image.source === 'wiki')
  let fetched = 0
  let failed = 0
  let done = 0

  const work = async (e: CatalogueEntry) => {
    const stem = e.image.path.slice(IMAGE_DIR.length + 1).replace(/\.[^.]+$/, '')
    const have = cached.get(stem)
    if (have) {
      e.image.path = `${IMAGE_DIR}/${have}`
      return
    }
    for (const url of sources.get(e.id) ?? []) {
      try {
        const res = await fetchWithRetry(url, 'image/webp,image/*')
        const type = (res.headers.get('content-type') ?? '').split(';')[0]
        if (!res.ok || !IMAGE_TYPES.has(type) || Number(res.headers.get('content-length') ?? 0) > MAX_DOWNLOAD_BYTES) {
          await res.body?.cancel()
          continue
        }
        const bytes = new Uint8Array(await res.arrayBuffer())
        if (bytes.length > MAX_DOWNLOAD_BYTES) continue
        const file = `${stem}.webp`
        writeFileSync(join(dir, `${file}.part`), await optimize(bytes, width))
        renameSync(join(dir, `${file}.part`), join(dir, file))
        addToManifest(dir, file)
        e.image.path = `${IMAGE_DIR}/${file}`
        fetched++
        return
      } catch {
        // try the next source
      }
    }
    failed++
    fallbackToCategory(e)
  }

  const queue = [...todo]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let e; (e = queue.shift()); ) {
        await work(e)
        if (++done % 1000 === 0) log(`images: ${done}/${todo.length}`)
      }
    }),
  )
  log(`images: ${todo.length - fetched - failed} cached, ${fetched} downloaded, ${failed} unavailable (category icon used)`)
}

async function markMissingImages(entries: CatalogueEntry[], outDir: string, width: number) {
  const cached = await prepareImageCache(join(outDir, IMAGE_DIR), width)
  for (const e of entries) {
    if (e.image.source !== 'wiki') continue
    const have = cached.get(e.image.path.slice(IMAGE_DIR.length + 1).replace(/\.[^.]+$/, ''))
    if (have) e.image.path = `${IMAGE_DIR}/${have}`
    else fallbackToCategory(e)
  }
}

/** Standalone page to eyeball the catalogue (open the file directly; data is inlined). */
function previewHtml(catalogue: ReturnType<typeof buildCatalogue>): string {
  const data = JSON.stringify({
    categories: catalogue.categories.map(({ id, label, iconPath, count }) => ({ id, label, iconPath, count })),
    items: catalogue.items.map(({ id, name, category, manufacturer, unit, image }) => ({ id, name, category, manufacturer, unit, image })),
  }).replaceAll('<', '\\u003c')
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Catalogue preview</title>
<style>
:root{color-scheme:dark;--bg:#0d1520;--card:#152233;--line:#24364d;--text:#dce6f2;--muted:#8aa0b8;--accent:#4fb3ff}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.4 system-ui,sans-serif}
header{position:sticky;top:0;background:var(--bg);padding:12px 16px;border-bottom:1px solid var(--line);z-index:1}
input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--text);font-size:15px}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.chip{display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:none;color:var(--muted);cursor:pointer;font-size:13px}
.chip img{width:16px;height:16px}.chip[aria-pressed=true]{border-color:var(--accent);color:var(--text)}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.pic{aspect-ratio:4/3;background:#0a111a;display:flex;align-items:center;justify-content:center}
.pic img{width:100%;height:100%;object-fit:cover}.pic img.icon{width:56%;height:56%;object-fit:contain;opacity:.9}
.meta{padding:8px 10px}.name{font-weight:600;font-size:13px}.sub{color:var(--muted);font-size:12px}
#count{color:var(--muted);font-size:12px;margin-top:8px}
</style>
<header><input id="q" placeholder="Search items, e.g. p6 mag, gold, behr" autofocus><div class="chips" id="chips"></div><div id="count"></div></header>
<main id="grid"></main>
<script>
const D=${data};let cat=null;
const chips=document.getElementById('chips'),grid=document.getElementById('grid'),q=document.getElementById('q'),count=document.getElementById('count');
const label=Object.fromEntries(D.categories.map(c=>[c.id,c.label]));
for(const c of D.categories){const b=document.createElement('button');b.className='chip';b.innerHTML='<img src="'+c.iconPath+'" alt="">'+c.label+' <span>'+c.count+'</span>';
b.onclick=()=>{cat=cat===c.id?null:c.id;for(const x of chips.children)x.setAttribute('aria-pressed',x===b&&cat!==null);render()};chips.append(b)}
function render(){const t=q.value.toLowerCase().split(/\\s+/).filter(Boolean);
const hits=D.items.filter(e=>(!cat||e.category===cat)&&t.every(w=>(e.name+' '+e.id+' '+(e.manufacturer||'')).toLowerCase().includes(w)));
count.textContent=hits.length+' items'+(hits.length>300?' (showing 300)':'');
grid.innerHTML=hits.slice(0,300).map(e=>'<div class="card"><div class="pic"><img loading="lazy" class="'+(e.image.source==='wiki'?'':'icon')+'" src="'+e.image.path+'" alt=""></div><div class="meta"><div class="name">'+e.name.replace(/</g,'&lt;')+'</div><div class="sub">'+label[e.category]+' · '+e.unit.toUpperCase()+(e.manufacturer?' · '+e.manufacturer.replace(/</g,'&lt;'):'')+'</div></div></div>').join('')}
q.oninput=render;render();
</script>
<footer style="padding:16px;color:var(--muted);font-size:12px">Item data and images: Star Citizen Wiki (api.star-citizen.wiki). Icons and game content © Cloud Imperium Games. Unofficial fan tool.</footer>
`
}

async function main() {
  const outDir = resolve(opts.out!)
  const thumbWidth = Number(opts['thumb-width'])
  const gameDir = findGameDir()
  const gameBuild = gameBuildOf(gameDir)
  log(`game: ${gameDir} (${gameBuild ?? 'unknown build'})`)
  log(`out: ${outDir}`)
  mkdirSync(outDir, { recursive: true })

  const gameIcons = extractGameIcons(gameDir, outDir)
  const { items, commodities } = await wikiData(outDir)
  const wikiVersion = wikiVersionOf(items)
  log(`wiki: ${items.length} items, ${commodities.length} commodities (${wikiVersion ?? 'unknown version'})`)

  const catalogue = buildCatalogue({ items, commodities, gameIcons, gameBuild, wikiVersion, thumbWidth, now: new Date() })

  // Fallback image URLs per entry: requested-width thumbnail, then the wiki's own thumbnail/original.
  const byClass = new Map(items.map((i) => [i.class_name, i]))
  const byKey = new Map(commodities.map((c) => [`commodity:${c.key}`, c]))
  const sources = new Map<string, string[]>()
  for (const e of catalogue.items) {
    if (!e.imageUrl) continue
    const img = pickWikiImage((byClass.get(e.id) ?? byKey.get(e.id))?.images)
    sources.set(e.id, [...new Set([e.imageUrl, img?.thumbnail_url, img?.original_url].filter((u): u is string => !!u))])
  }

  if (opts['no-images']) await markMissingImages(catalogue.items, outDir, thumbWidth)
  else await downloadImages(catalogue.items, outDir, sources, thumbWidth)

  writeFileSync(join(outDir, 'catalogue.json'), JSON.stringify(catalogue, null, 1))
  writeFileSync(join(outDir, 'preview.html'), previewHtml(catalogue))

  const bySource = { wiki: 0, game: 0, category: 0 }
  for (const e of catalogue.items) bySource[e.image.source]++
  log(`wrote ${catalogue.items.length} entries → ${join(outDir, 'catalogue.json')}`)
  log(`images: ${bySource.wiki} wiki, ${bySource.game} game icon, ${bySource.category} category icon`)
  for (const c of catalogue.categories) {
    const inCat = catalogue.items.filter((e) => e.category === c.id)
    const withOwn = inCat.filter((e) => e.image.source !== 'category').length
    log(`  ${c.label.padEnd(24)} ${String(c.count).padStart(5)}  own image ${inCat.length ? Math.round((100 * withOwn) / inCat.length) : 0}%`)
  }
}

await main()
