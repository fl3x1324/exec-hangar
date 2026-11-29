/**
 * The finder's HTML report: one self-contained file (data, thumbnails and
 * script inline), so it opens offline from disk and can be shared as-is.
 */

export interface ReportRow {
  channel: string
  player: string
  place: { id: string; code: string | null; name: string; system: string | null; body: string | null }
  item: { cls: string; name: string; category: string; img: number }
  quantity: number
  uncertain: boolean
  missingHistory: boolean
  stored: boolean
  lastAt: string
  events: { at: string; dir: 'in' | 'out'; amount: number | null; via: string; entityId: string | null }[]
}

export interface ReportModel {
  generatedAt: string
  gameBuild: string
  logs: number
  /** Patches scanned, e.g. ["LIVE 4.10"]; empty when all logs were scanned. */
  patches: string[]
  firstAt: string | null
  lastAt: string | null
  players: string[]
  categories: Record<string, string>
  rows: ReportRow[]
  /** Image index → data URI (only images the rows use). */
  images: Record<number, string>
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

export function renderReport(m: ReportModel): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Storage Finder</title>
<style>
:root { color-scheme: dark; --bg:#09090b; --card:#18181b; --line:#27272a; --text:#f4f4f5; --muted:#a1a1aa; --dim:#71717a; --accent:#38bdf8; --in:#4ade80; --out:#fb923c; --warn:#fbbf24; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.45 system-ui, "Segoe UI", sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0; letter-spacing: .02em; }
h1 span { color: var(--accent); }
.sub { color: var(--muted); margin: 4px 0 20px; }
.controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; position: sticky; top: 0; background: var(--bg); padding: 10px 0; z-index: 2; border-bottom: 1px solid var(--line); }
input[type=search], select { background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 9px 12px; font: inherit; }
input[type=search] { flex: 1 1 280px; min-width: 0; font-size: 16px; }
input[type=search]:focus, select:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
select { max-width: 100%; }
label.chk { color: var(--muted); display: flex; gap: 6px; align-items: center; cursor: pointer; user-select: none; }
.count { color: var(--dim); margin: 14px 0 6px; font-size: 13px; }
.place { background: var(--card); border: 1px solid var(--line); border-radius: 12px; margin: 14px 0; overflow: hidden; }
.place > header { padding: 12px 14px; border-bottom: 1px solid var(--line); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.place > header b { font-size: 16px; }
.place > header .where { color: var(--muted); }
.place > header .code { color: var(--dim); font: 12px ui-monospace, monospace; margin-left: auto; }
.row { display: grid; grid-template-columns: 44px 1fr auto; gap: 12px; align-items: center; padding: 8px 14px; border-top: 1px solid var(--line); cursor: pointer; }
.place > header + .row { border-top: 0; }
.row:hover { background: #1f1f23; }
.row img { width: 44px; height: 44px; object-fit: contain; background: #0f0f12; border-radius: 8px; }
.row .name { font-weight: 600; overflow-wrap: anywhere; }
.row .meta { color: var(--muted); font-size: 12.5px; }
.row .qty { font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.row.gone { opacity: .55; }
.row.gone .qty { color: var(--dim); font-weight: 500; }
.tag { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); margin-left: 6px; vertical-align: 1px; }
.tag.warn { color: var(--warn); border-color: #78350f; }
.tag.ch { color: var(--accent); border-color: #075985; }
.hist { grid-column: 1 / -1; margin: 4px 0 2px 56px; padding: 0; list-style: none; color: var(--muted); font-size: 13px; }
.hist li { padding: 2px 0; }
.hist .in { color: var(--in); } .hist .out { color: var(--out); }
.empty { color: var(--muted); text-align: center; padding: 48px 0; }
footer { color: var(--dim); font-size: 12.5px; margin-top: 32px; border-top: 1px solid var(--line); padding-top: 14px; }
footer p { margin: 6px 0; }
a { color: var(--accent); }
@media (max-width: 560px) { .place > header .code { margin-left: 0; width: 100%; } .hist { margin-left: 0; } }
</style>
</head>
<body>
<main>
  <h1>Storage <span>Finder</span></h1>
  <p class="sub" id="sub"></p>
  <div class="controls">
    <input type="search" id="q" placeholder="Search items or places, e.g. quartz, orbituary" autofocus>
    <select id="place"><option value="">All places</option></select>
    <label class="chk"><input type="checkbox" id="gone"> Show items taken out</label>
  </div>
  <div class="count" id="count"></div>
  <div id="list"></div>
  <footer>
    <p>Built from your Game.log files only. Quantities are what the logs show moving through storage terminals: items bought, rewarded or stored before your oldest log aren't counted, freight elevator cargo isn't logged by item, and quality isn't logged at all. Check in game before you rely on it.</p>
    <p>Item names and pictures: <a href="https://starcitizen.tools">Star Citizen Wiki</a> (CC BY-SA). Other names: the game's own text. Unofficial fan tool, not affiliated with Cloud Imperium Games.</p>
  </footer>
</main>
<script type="application/json" id="data">${json(m)}</script>
<script>
const D = JSON.parse(document.getElementById('data').textContent)
const $ = (id) => document.getElementById(id)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const fmt = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const multiCh = new Set(D.rows.map((r) => r.channel)).size > 1
const VIA = { move: '', store: ' (stored from hands/back)', equip: ' (equipped)', drop: ' (dropped)' }
const placeKey = (r) => r.channel + '|' + r.place.id
const placeLabel = (p) => p.name + (p.body ? ' · ' + p.body : '') + (p.system ? ' · ' + p.system : '')
D.rows.forEach((r, i) => { r.i = i; r.hay = [r.item.name, r.item.cls, r.place.name, r.place.code, r.place.system, r.place.body, D.categories[r.item.category], r.player].join(' ').toLowerCase() })

$('sub').textContent = (D.players.length ? D.players.join(', ') + ' · ' : '') + D.logs + ' log files' + (D.patches.length ? ' (patch ' + D.patches.join(', ') + ')' : '') +
  (D.firstAt ? ', ' + day(D.firstAt) + ' – ' + day(D.lastAt) : '') + ' · generated ' + fmt(D.generatedAt)

function fillPlaces() {
  const showGone = $('gone').checked
  const counts = new Map()
  for (const r of D.rows) if (showGone || r.stored) { const k = placeKey(r); const c = counts.get(k) || { r, n: 0 }; c.n++; counts.set(k, c) }
  const sel = $('place'), cur = sel.value
  sel.length = 1
  ;[...counts.entries()].sort((a, b) => a[1].r.place.name.localeCompare(b[1].r.place.name)).forEach(([k, { r, n }]) => {
    sel.add(new Option((multiCh ? r.channel + ': ' : '') + placeLabel(r.place) + ' (' + n + ')', k))
  })
  sel.value = counts.has(cur) ? cur : ''
}

function qtyText(r) {
  if (!r.stored) return 'taken out'
  if (r.uncertain) return r.quantity ? '×' + r.quantity + '+' : 'some'
  return '×' + r.quantity
}

function render() {
  const words = $('q').value.toLowerCase().split(/\\s+/).filter(Boolean)
  const place = $('place').value, showGone = $('gone').checked
  const rows = D.rows.filter((r) => (showGone || r.stored) && (!place || placeKey(r) === place) && words.every((w) => r.hay.includes(w)))
  const groups = new Map()
  for (const r of rows) { const k = placeKey(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r) }
  const sorted = [...groups.values()].sort((a, b) => (b[0].lastAt > a[0].lastAt ? 1 : -1))
  const storedCount = rows.filter((r) => r.stored).length
  $('count').textContent = rows.length ? storedCount + ' item' + (storedCount === 1 ? '' : 's') + ' in storage' + (rows.length > storedCount ? ', ' + (rows.length - storedCount) + ' taken out' : '') + ' at ' + groups.size + ' place' + (groups.size === 1 ? '' : 's') : ''
  if (!rows.length) { $('list').innerHTML = '<p class="empty">' + (D.rows.length ? 'Nothing matches. Try fewer words, or tick “Show items taken out”.' : 'No storage moves found in these logs.') + '</p>'; return }
  $('list').innerHTML = sorted.map((g) => {
    const p = g[0].place
    const where = [p.body, p.system].filter(Boolean).join(' · ')
    return '<section class="place"><header><b>' + esc(p.name) + '</b>' + (where ? '<span class="where">' + esc(where) + '</span>' : '') +
      (multiCh ? '<span class="tag ch">' + esc(g[0].channel) + '</span>' : '') +
      '<span class="code">' + esc(p.code || 'storage #' + p.id) + '</span></header>' +
      g.sort((a, b) => (a.stored !== b.stored ? (a.stored ? -1 : 1) : a.item.name.localeCompare(b.item.name))).map(rowHtml).join('') + '</section>'
  }).join('')
}

function rowHtml(r) {
  const img = D.images[r.item.img]
  const last = r.events[r.events.length - 1]
  const notes = (r.missingHistory ? '<span class="tag warn" title="More was taken out than the logs saw going in: some arrived another way (bought, reward) or before your oldest log.">partial history</span>' : '') +
    (r.uncertain && r.stored ? '<span class="tag" title="Part of it went in with a multi-item move, which the game logs without counts.">count unknown</span>' : '')
  return '<div class="row' + (r.stored ? '' : ' gone') + '" data-i="' + r.i + '">' +
    (img ? '<img src="' + img + '" alt="" loading="lazy">' : '<span></span>') +
    '<div><div class="name">' + esc(r.item.name) + notes + '</div><div class="meta">' + esc(D.categories[r.item.category] || '') +
    ' · ' + (last.dir === 'in' ? 'stored ' : 'taken out ') + fmt(r.lastAt) + (D.players.length > 1 ? ' · ' + esc(r.player) : '') + '</div></div>' +
    '<div class="qty">' + qtyText(r) + '</div></div>'
}

$('list').addEventListener('click', (e) => {
  const row = e.target.closest('.row')
  if (!row) return
  const open = row.nextElementSibling
  if (open && open.classList.contains('hist')) { open.remove(); return }
  const r = D.rows[Number(row.dataset.i)]
  const ul = document.createElement('ul')
  ul.className = 'hist'
  ul.innerHTML = r.events.slice().reverse().map((e) => '<li><span class="' + e.dir + '">' + (e.dir === 'in' ? '+ in ' : '− out ') + (e.amount == null ? '(count not logged)' : e.amount) + '</span> · ' + fmt(e.at) + VIA[e.via] + (e.entityId ? ' · item #' + esc(e.entityId) : '') + '</li>').join('') +
    '<li>' + esc(r.item.cls) + '</li>'
  row.after(ul)
})

$('q').addEventListener('input', render)
$('place').addEventListener('change', render)
$('gone').addEventListener('change', () => { fillPlaces(); render() })
try { const q = new URLSearchParams(location.search).get('q'); if (q) $('q').value = q } catch {}
fillPlaces()
render()
</script>
</body>
</html>
`
}
