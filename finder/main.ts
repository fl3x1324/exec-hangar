/**
 * Star Citizen storage finder (offline). Reads Game.log and logbackups\*.log,
 * replays every storage-terminal move, and shows what is in which station's
 * storage as far as the logs tell, with readable names and pictures.
 *
 *   sc-storage-finder.exe                 scan, open the HTML report, then search in the console
 *   sc-storage-finder.exe quartz smg      scan and print matches only
 *
 * Options: --game <folder> (a LIVE/PTU folder or the StarCitizen folder; also SC_GAME_DIR),
 *          --patch latest|all|4.10|4.10.2 (default: ask when the logs span several patches,
 *          all otherwise), --out <file.html>, --no-open
 *
 * Nothing is sent anywhere: it only reads local files and writes the report.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { itemName, placeName, type NameTable } from '../src/core/gameNames'
import { compareVersions, latestRelease, matchesPatch, parseLogHeader, type LogBuild } from '../src/core/logHeader'
import { buildHoldings, StorageLogParser, type StorageEvent } from '../src/core/storageLog'
import { renderReport, type ReportModel, type ReportRow } from './report'

type Data = NameTable & { images: [number, number, string][] }

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: 'string' },
    out: { type: 'string' },
    patch: { type: 'string' },
    'no-open': { type: 'boolean', default: false },
  },
})

declare const FINDER_VERSION: string | undefined
const VERSION = typeof FINDER_VERSION === 'string' ? FINDER_VERSION : 'dev'
const isWindows = process.platform === 'win32'
const interactive = positionals.length === 0

// One reader for every prompt: leaving a `for await (... of console)` loop closes stdin for good.
let stdinLines: AsyncIterator<string> | null = null
async function readLine(): Promise<string | null> {
  stdinLines ??= console[Symbol.asyncIterator]()
  const r = await stdinLines.next()
  return r.done ? null : r.value
}

async function loadData(): Promise<{ data: Data; pack: Blob }> {
  // In the .exe the files are embedded; when run with `bun finder/main.ts` they're read from finder/data.
  const embedded = (Bun.embeddedFiles ?? []) as (Blob & { name?: string })[]
  const pick = (stem: string) => embedded.find((b) => b.name?.startsWith(stem)) ?? Bun.file(join(import.meta.dir, 'data', `${stem}.dat`))
  let text: string
  try {
    text = await pick('names').text()
  } catch {
    throw new Error('Name data missing: run `bun run finder:data` first.')
  }
  return { data: JSON.parse(text) as Data, pack: pick('images') }
}

/** Star Citizen channel folders (LIVE, PTU, ...) that hold logs. */
function findChannels(): { channel: string; dir: string }[] {
  const hasLogs = (d: string) => existsSync(join(d, 'Game.log')) || existsSync(join(d, 'logbackups'))
  const channelsIn = (root: string) => {
    if (hasLogs(root)) return [{ channel: basename(root), dir: root }]
    try {
      return readdirSync(root)
        .map((n) => ({ channel: n, dir: join(root, n) }))
        .filter((c) => statSync(c.dir).isDirectory() && hasLogs(c.dir))
    } catch {
      return []
    }
  }
  const given = opts.game ?? process.env.SC_GAME_DIR
  if (given) return channelsIn(given)
  const roots = isWindows
    ? 'CDEFGHIJ'.split('').flatMap((d) => [
        `${d}:\\Program Files\\Roberts Space Industries\\StarCitizen`,
        `${d}:\\Roberts Space Industries\\StarCitizen`,
        `${d}:\\Games\\Roberts Space Industries\\StarCitizen`,
        `${d}:\\StarCitizen`,
      ])
    : ['/mnt/c/Program Files/Roberts Space Industries/StarCitizen']
  for (const r of roots) {
    const found = channelsIn(r)
    if (found.length) return found.sort((a, b) => (a.channel === 'LIVE' ? -1 : b.channel === 'LIVE' ? 1 : a.channel.localeCompare(b.channel)))
  }
  return []
}

interface Scan {
  channel: string
  events: StorageEvent[]
  locations: Map<string, string>
  logs: number
}

interface LogFile {
  path: string
  build: LogBuild
}

/** Every log of a channel with the build that wrote it (reads only each file's first 64 KB). */
async function listLogs(dir: string): Promise<LogFile[]> {
  const backups = join(dir, 'logbackups')
  const paths = existsSync(backups) ? readdirSync(backups).filter((f) => f.toLowerCase().endsWith('.log')).map((f) => join(backups, f)) : []
  if (existsSync(join(dir, 'Game.log'))) paths.push(join(dir, 'Game.log'))
  const out: LogFile[] = []
  for (const path of paths) {
    let head = ''
    try {
      head = await Bun.file(path).slice(0, 65536).text()
    } catch {
      // unreadable: still listed, scanning will skip it
    }
    out.push({ path, build: parseLogHeader(head, basename(path)) })
  }
  return out
}

/** "latest" (newest release per channel), "all", or a release/patch like "4.10" / "4.10.2". */
function selectLogs(files: LogFile[], patch: string): LogFile[] {
  if (patch === 'all') return files
  const want = patch === 'latest' ? latestRelease(files.map((f) => f.build)) : patch
  return want ? files.filter((f) => matchesPatch(f.build, want)) : files
}

/** Release lines in these logs, newest first, with log counts. */
function releases(files: LogFile[]): [string, number][] {
  const n = new Map<string, number>()
  for (const f of files) n.set(f.build.release ?? 'unknown', (n.get(f.build.release ?? 'unknown') ?? 0) + 1)
  return [...n].sort((a, b) => (a[0] === 'unknown' ? 1 : b[0] === 'unknown' ? -1 : compareVersions(b[0], a[0])))
}

async function askPatch(found: [string, number][]): Promise<string> {
  const list = found.map(([r, n]) => `${r} (${n} logs)`).join(', ')
  process.stdout.write(`\nYour logs are from several patches: ${list}.\n` + `Press Enter for the newest only (${found[0][0]}), type "all" for everything, or a patch like ${found[0][0]}: `)
  for (let line = await readLine(); line != null; line = await readLine()) {
    const v = line.trim().toLowerCase()
    if (!v) return 'latest'
    if (v === 'all' || v === 'a') return 'all'
    if (/^\d+\.\d+(\.\d+)?$/.test(v)) return v
    process.stdout.write('Enter, "all", or a patch like 4.10: ')
  }
  return 'latest'
}

async function scanChannel(channel: string, files: string[], progress: (done: number, total: number) => void): Promise<Scan> {
  const parser = new StorageLogParser()
  for (let i = 0; i < files.length; i++) {
    progress(i, files.length)
    parser.startFile()
    try {
      // Streamed in chunks: log files can be hundreds of MB.
      let rest = ''
      for await (const chunk of Bun.file(files[i]).stream().pipeThrough(new TextDecoderStream())) {
        const text = rest + chunk
        let a = 0
        for (let b = text.indexOf('\n'); b >= 0; a = b + 1, b = text.indexOf('\n', a))
          if (text.charCodeAt(a) === 60 /* < */) parser.feed(text.slice(a, b))
        rest = text.slice(a)
      }
      if (rest.charCodeAt(0) === 60) parser.feed(rest)
    } catch {
      // Unreadable file (e.g. locked): skip it.
    }
  }
  progress(files.length, files.length)
  return { channel, events: parser.events, locations: parser.locations, logs: files.length }
}

function toRows(scans: Scan[], data: Data): ReportRow[] {
  const rows: ReportRow[] = []
  for (const s of scans) {
    for (const h of buildHoldings(s.events)) {
      const code = s.locations.get(h.locationId) ?? null
      const place = code ? placeName(code, data) : { name: `Unnamed storage #${h.locationId}`, system: null, body: null }
      const item = itemName(h.itemClass, data)
      rows.push({
        channel: s.channel,
        player: h.player,
        place: { id: h.locationId, code, name: place.name, system: place.system, body: place.body },
        item: { cls: h.itemClass, name: item.name, category: item.category, img: item.img },
        quantity: h.quantity,
        uncertain: h.uncertain,
        missingHistory: h.missingHistory,
        stored: h.stored,
        lastAt: h.lastAt,
        events: h.events.map((e) => ({ at: e.at, dir: e.dir, amount: e.amount, via: e.via, entityId: e.entityId })),
      })
    }
  }
  return rows
}

async function imageUris(rows: ReportRow[], data: Data, pack: Blob, extra: number[]): Promise<Record<number, string>> {
  const out: Record<number, string> = {}
  const want = new Set([...rows.map((r) => r.item.img), ...extra].filter((i) => i >= 0 && data.images[i]))
  for (const i of want) {
    const [off, len, type] = data.images[i]
    const bytes = Buffer.from(await pack.slice(off, off + len).arrayBuffer())
    out[i] = `data:${type};base64,${bytes.toString('base64')}`
  }
  return out
}

const when = (iso: string) => {
  const d = new Date(iso)
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
  })
}

function search(rows: ReportRow[], query: string, data: Data) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = rows
    .filter((r) => {
      const hay = [r.item.name, r.item.cls, r.place.name, r.place.code, r.place.system, r.place.body, data.categories[r.item.category]?.[0]].join(' ').toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    .sort((a, b) => (a.stored !== b.stored ? (a.stored ? -1 : 1) : a.lastAt < b.lastAt ? 1 : -1))
  if (!hits.length) return console.log('  Nothing found. Try fewer or shorter words.')
  const multiCh = new Set(rows.map((r) => r.channel)).size > 1
  for (const r of hits.slice(0, 25)) {
    const qty = !r.stored ? 'taken out' : r.uncertain ? (r.quantity ? `x${r.quantity}+` : 'some') : `x${r.quantity}`
    const where = [r.place.name, r.place.body, r.place.system].filter(Boolean).join(', ')
    const verb = r.events[r.events.length - 1].dir === 'in' ? 'stored' : 'taken out'
    console.log(`  ${r.stored ? '*' : ' '} ${r.item.name}  ${qty}`)
    console.log(`      ${multiCh ? `[${r.channel}] ` : ''}${where}  (${verb} ${when(r.lastAt)})${r.missingHistory ? '  [partial history]' : ''}`)
  }
  if (hits.length > 25) console.log(`  ... and ${hits.length - 25} more (see the report).`)
}

async function waitForEnter(msg: string) {
  if (!interactive || !process.stdin.isTTY) return
  process.stdout.write(msg)
  await readLine()
}

async function main() {
  const { data, pack } = await loadData()
  console.log(`Star Citizen Storage Finder ${VERSION} (unofficial) · names from game build ${data.gameBuild}`)
  const channels = findChannels()
  if (!channels.length) {
    console.log('\nCould not find Star Citizen logs. Start it with --game "<your StarCitizen\\LIVE folder>".')
    return waitForEnter('\nPress Enter to close.')
  }

  const logs = await Promise.all(channels.map(async (c) => ({ ...c, files: await listLogs(c.dir) })))
  let patch = opts.patch?.trim().toLowerCase()
  if (!patch) {
    const found = releases(logs.flatMap((c) => c.files))
    patch = found.filter(([r]) => r !== 'unknown').length > 1 && interactive && process.stdin.isTTY ? await askPatch(found) : 'all'
  }
  const picked = logs.map((c) => ({ ...c, files: selectLogs(c.files, patch) }))
  const patches = picked.flatMap((c) => releases(c.files).map(([r]) => `${c.channel} ${r}`))
  console.log(patch === 'all' ? `Scanning all patches: ${patches.join(', ')}` : `Scanning ${patch === 'latest' ? 'the newest patch' : `patch ${patch}`}: ${patches.join(', ') || 'no matching logs'}`)

  const t0 = performance.now()
  const scans: Scan[] = []
  for (const c of picked) {
    scans.push(
      await scanChannel(c.channel, c.files.map((f) => f.path), (done, total) => {
        if (process.stdout.isTTY) process.stdout.write(`\rReading ${c.channel} logs: ${done}/${total}   `)
      }),
    )
    if (process.stdout.isTTY) process.stdout.write('\n')
    else console.log(`Read ${c.channel}: ${scans.at(-1)!.logs} logs`)
  }
  const rows = toRows(scans, data)
  const all = scans.flatMap((s) => s.events)
  const times = all.map((e) => e.at).sort()
  const stored = rows.filter((r) => r.stored)
  const places = new Set(stored.map((r) => `${r.channel}|${r.place.id}`))
  console.log(
    `${all.length} storage moves in ${scans.reduce((n, s) => n + s.logs, 0)} logs` +
      (times.length ? ` (${when(times[0])} to ${when(times.at(-1)!)})` : '') +
      `, read in ${((performance.now() - t0) / 1000).toFixed(1)} s.`,
  )
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  console.log(`${plural(stored.length, 'item')} in storage at ${plural(places.size, 'place')}, as far as the logs show.`)

  if (!interactive) {
    console.log(`\nSearch: ${positionals.join(' ')}`)
    return search(rows, positionals.join(' '), data)
  }

  const model: ReportModel = {
    generatedAt: new Date().toISOString(),
    gameBuild: data.gameBuild,
    logs: scans.reduce((n, s) => n + s.logs, 0),
    patches: patch === 'all' ? [] : patches,
    firstAt: times[0] ?? null,
    lastAt: times.at(-1) ?? null,
    players: [...new Set(all.map((e) => e.player))],
    categories: Object.fromEntries(Object.entries(data.categories).map(([id, [label]]) => [id, label])),
    rows,
    images: await imageUris(rows, data, pack, []),
  }
  const out =
    opts.out ?? (isWindows && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'exec-hangars', 'storage-finder.html') : join(process.cwd(), 'storage-finder.html'))
  await mkdir(join(out, '..'), { recursive: true })
  await Bun.write(out, renderReport(model))
  console.log(`\nReport: ${out}`)
  if (isWindows && !opts['no-open']) {
    Bun.spawn(['explorer.exe', out])
    console.log('(opened in your browser)')
  }

  if (!process.stdin.isTTY) return
  process.stdout.write('\nType part of an item or place name to search here (Enter on its own to quit).\n> ')
  for (let line = await readLine(); line?.trim(); line = await readLine()) {
    search(rows, line, data)
    process.stdout.write('\n> ')
  }
}

main().catch(async (e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`)
  await waitForEnter('\nPress Enter to close.')
  process.exit(1)
})
