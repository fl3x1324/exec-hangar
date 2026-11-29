import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import {
  addLocation,
  bankSignIn,
  bankSignOut,
  getHistory,
  recordEntry,
  removeLocation,
  searchItems,
  voidEntry,
  type BankView,
  type CatalogueItem,
  type Entry,
  type EntryKind,
  type Holding,
  type Location,
} from './bank.functions'
import { fmtRel } from './format'
import { DEFAULT_QUALITY, MAX_QUALITY } from '#/core/quality'

/** /bank: what the org bank holds and where; bankers record deposits, withdrawals and recounts. */

const input =
  'w-full rounded-lg border border-zinc-700 bg-black/40 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-emerald-500/70'
const primary =
  'rounded-full bg-emerald-400 px-5 py-2 text-sm font-semibold uppercase tracking-[0.08em] text-black shadow-[0_0_18px_rgb(52_211_153/0.4)] hover:bg-emerald-300 disabled:opacity-50'
const pill = 'rounded-full border border-zinc-700 px-3 py-1 text-zinc-300 hover:border-zinc-500'
const ghost = 'rounded-full px-3 py-1 text-xs ring-1 ring-white/10 hover:bg-white/10 disabled:opacity-40'
const label = 'font-mono text-[10px] uppercase tracking-[0.3em] text-zinc-500'

const KIND_LABEL: Record<EntryKind, string> = { deposit: 'Deposit', withdrawal: 'Withdraw', correction: 'Recount' }

export function fmtQty(q: number, unit: 'scu' | 'pcs') {
  const n = unit === 'scu' ? q.toLocaleString('en-US', { maximumFractionDigits: 2 }) : q.toLocaleString('en-US')
  return `${n} ${unit === 'scu' ? 'SCU' : 'pcs'}`
}

/** Small quality tag, e.g. "Q500". */
function Q({ q }: { q: number }) {
  return (
    <span className="rounded px-1 font-mono text-[10px] text-violet-300 ring-1 ring-violet-400/30" title={`Quality ${q}`}>
      Q{q}
    </span>
  )
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Current time on the client only (null during SSR, so dates don't cause hydration mismatches). */
function useNow(dep?: unknown) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => setNow(Date.now()), [dep])
  return now
}

type Dialog =
  | { type: 'signin' }
  | { type: 'entry'; item?: CatalogueItem; kind?: EntryKind; locationId?: string; quality?: number }
  | { type: 'item'; itemId: string }
  | null

export function BankPage({ view }: { view: BankView }) {
  const router = useRouter()
  const signOut = useServerFn(bankSignOut)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [locationId, setLocationId] = useState<string>('')
  const banker = view.banker
  const locName = useMemo(() => new Map(view.locations.map((l) => [l.id, l.name])), [view.locations])
  const catMeta = useMemo(() => new Map((view.catalogue?.categories ?? []).map((c) => [c.id, c])), [view.catalogue])

  const visible = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    const order = new Map((view.catalogue?.categories ?? []).map((c, i) => [c.id, i]))
    return view.holdings
      .map((h) => {
        if (!locationId) return h
        const at = h.byLocation.filter((b) => b.locationId === locationId)
        return at.length ? { ...h, byLocation: at, total: at.reduce((s, b) => s + b.quantity, 0) } : null
      })
      .filter((h): h is Holding => !!h)
      .filter((h) => !category || h.item.category === category)
      .filter((h) => terms.every((t) => `${h.item.name} ${h.item.manufacturer ?? ''} ${h.item.id}`.toLowerCase().includes(t)))
      .sort((a, b) => (order.get(a.item.category) ?? 99) - (order.get(b.item.category) ?? 99) || a.item.name.localeCompare(b.item.name))
  }, [view.holdings, view.catalogue, query, category, locationId])

  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const h of view.holdings) m.set(h.item.category, (m.get(h.item.category) ?? 0) + 1)
    return m
  }, [view.holdings])

  const refresh = () => router.invalidate()
  const selected = dialog?.type === 'item' ? view.holdings.find((h) => h.item.id === dialog.itemId) : undefined

  return (
    <div className="relative min-h-dvh overflow-hidden bg-[#060708] font-chakra text-zinc-100">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(90% 40% at 50% 0%, rgb(56 189 248 / 0.12), transparent 70%)' }}
      />
      <div className="relative mx-auto max-w-7xl px-4 pb-28 pt-5 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className={label}>Org · inventory</div>
            <div className="text-lg font-semibold uppercase tracking-[0.12em]">Org Bank</div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link to="/" className={pill}>
              ← Hangar timer
            </Link>
            {banker ? (
              <>
                <span className="rounded-full border border-sky-500/40 px-3 py-1 text-sky-200" title="Signed in as banker">
                  ◆ {banker.name}
                </span>
                <button
                  className={pill}
                  onClick={async () => {
                    await signOut()
                    await refresh()
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <button className={pill} onClick={() => setDialog({ type: 'signin' })}>
                Banker sign-in
              </button>
            )}
          </div>
        </header>

        {!view.catalogue && (
          <div className="mt-6 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <b>No item catalogue on the server.</b> Build it with <code className="font-mono">bun run catalogue</code> and copy{' '}
            <code className="font-mono">data/catalogue/</code> into the server's data folder.
          </div>
        )}

        <div className="mt-8 flex flex-wrap items-end gap-3">
          <label className="min-w-[16rem] flex-1">
            <span className="sr-only">Search the bank</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the bank: gold, p6 mag, behring…"
              className={input}
            />
          </label>
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={`${input} w-auto`} aria-label="Location">
            <option value="">All locations</option>
            {view.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.system ? ` · ${l.system}` : ''}
              </option>
            ))}
          </select>
          {banker && (
            <button className={primary} onClick={() => setDialog({ type: 'entry' })} disabled={!view.catalogue}>
              + Record
            </button>
          )}
        </div>

        {categoryCounts.size > 1 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(view.catalogue?.categories ?? [])
              .filter((c) => categoryCounts.has(c.id))
              .map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategory(category === c.id ? null : c.id)}
                  aria-pressed={category === c.id}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                    category === c.id ? 'border-sky-400/70 text-zinc-100' : 'border-zinc-800 text-zinc-400 hover:border-zinc-600'
                  }`}
                >
                  <img src={c.icon} alt="" className="h-3.5 w-3.5 opacity-80" />
                  {c.label}
                  <span className="font-mono text-zinc-500">{categoryCounts.get(c.id)}</span>
                </button>
              ))}
          </div>
        )}

        <section className="mt-6">
          {view.holdings.length === 0 ? (
            <Empty banker={!!banker} hasLocations={view.locations.length > 0} onSignIn={() => setDialog({ type: 'signin' })} />
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-500">Nothing in the bank matches.</p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
              {visible.map((h) => (
                <HoldingCard
                  key={h.item.id}
                  h={h}
                  categoryLabel={catMeta.get(h.item.category)?.label ?? h.item.category}
                  locName={locName}
                  onOpen={() => setDialog({ type: 'item', itemId: h.item.id })}
                />
              ))}
            </div>
          )}
        </section>

        <div className="mt-12 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Activity initial={view.recent} canVoid={!!banker} onChange={refresh} />
          <Locations locations={view.locations} holdings={view.holdings} editable={!!banker} onChange={refresh} />
        </div>

        {view.catalogue && (
          <footer className="mt-12 text-[11px] text-zinc-600">
            Catalogue: game {view.catalogue.gameBuild ?? '?'} · wiki data {view.catalogue.wikiVersion ?? '?'}. Item data and images:
            Star Citizen Wiki (api.star-citizen.wiki). Icons and game content © Cloud Imperium Games. Unofficial fan tool.
          </footer>
        )}
      </div>

      {dialog?.type === 'signin' && (
        <SignIn
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null)
            await refresh()
          }}
        />
      )}
      {dialog?.type === 'entry' && (
        <EntryDialog
          view={view}
          preset={dialog}
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null)
            await refresh()
          }}
        />
      )}
      {dialog?.type === 'item' && selected && (
        <ItemDialog
          h={selected}
          locName={locName}
          categoryLabel={catMeta.get(selected.item.category)?.label ?? selected.item.category}
          banker={!!banker}
          onClose={() => setDialog(null)}
          onAction={(kind, locationId, quality) => setDialog({ type: 'entry', item: selected.item, kind, locationId, quality })}
          onChange={refresh}
        />
      )}
    </div>
  )
}

function ItemImage({ item, className }: { item: CatalogueItem; className?: string }) {
  return (
    <div className={`grid place-items-center overflow-hidden bg-[#0a0d11] ${className ?? ''}`}>
      {item.img ? (
        <img
          src={item.img}
          alt=""
          loading="lazy"
          className={item.icon ? 'h-[52%] w-[52%] object-contain opacity-85' : 'h-full w-full object-cover'}
        />
      ) : null}
    </div>
  )
}

function HoldingCard({
  h,
  categoryLabel,
  locName,
  onOpen,
}: {
  h: Holding
  categoryLabel: string
  locName: Map<string, string>
  onOpen: () => void
}) {
  return (
    <button
      onClick={onOpen}
      className="group overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/70 text-left transition hover:border-zinc-600 hover:shadow-[0_0_24px_rgb(56_189_248/0.08)]"
    >
      <ItemImage item={h.item} className="aspect-[4/3] border-b border-zinc-800/80" />
      <div className="p-3">
        <div className="line-clamp-2 text-sm font-semibold leading-snug">{h.item.name}</div>
        <div className="mt-0.5 truncate text-[11px] text-zinc-500">
          {categoryLabel}
          {h.item.manufacturer ? ` · ${h.item.manufacturer}` : ''}
        </div>
        <div className="mt-2 font-door text-2xl font-bold tracking-wide text-sky-200">{fmtQty(h.total, h.item.unit)}</div>
        <div className="mt-1 space-y-0.5 font-mono text-[10px] text-zinc-500">
          {h.byLocation.slice(0, 3).map((b) => (
            <div key={`${b.locationId}:${b.quality}`} className="flex items-center justify-between gap-2">
              <span className="truncate">{locName.get(b.locationId) ?? '?'}</span>
              <span className="flex shrink-0 items-center gap-1.5 text-zinc-400">
                <Q q={b.quality} />
                {fmtQty(b.quantity, h.item.unit)}
              </span>
            </div>
          ))}
          {h.byLocation.length > 3 && <div>+{h.byLocation.length - 3} more</div>}
        </div>
      </div>
    </button>
  )
}

function Empty({ banker, hasLocations, onSignIn }: { banker: boolean; hasLocations: boolean; onSignIn: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-zinc-800 px-6 py-14 text-center">
      <div className="font-door text-4xl font-black tracking-[0.18em] text-zinc-500">VAULT EMPTY</div>
      <p className="mx-auto mt-3 max-w-md text-sm text-zinc-400">
        {banker
          ? hasLocations
            ? 'Record the first deposit with + Record.'
            : 'Add a bank location below (e.g. Starlight Station, Pyro), then record the first deposit.'
          : 'Nothing has been recorded yet. Bankers sign in with the banker token from the admin.'}
      </p>
      {!banker && (
        <button onClick={onSignIn} className={`${ghost} mt-4 text-zinc-200`}>
          Banker sign-in
        </button>
      )}
    </div>
  )
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:items-center" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-xl border border-zinc-800 bg-[#0b0e12] p-5 shadow-2xl sm:p-6`}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className={label}>{title}</h2>
          <button onClick={onClose} className="text-xs text-zinc-500 hover:text-zinc-200" aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function SignIn({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const signIn = useServerFn(bankSignIn)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Modal title="Banker sign-in" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            const res = await signIn({ data: { token } })
            if (res.ok) onDone()
            else setError('That is not an active banker token.')
          } catch {
            setError('Could not reach the server.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <label className="block text-sm text-zinc-400">
          Banker token (from the org admin, starts with <code className="font-mono text-zinc-300">ehb_</code>)
          <input
            type="password"
            autoComplete="off"
            autoFocus
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className={`mt-1.5 font-mono ${input}`}
          />
        </label>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button type="submit" disabled={busy || !token.trim()} className={primary}>
          {busy ? 'Checking…' : 'Sign in'}
        </button>
      </form>
    </Modal>
  )
}

function ItemPicker({ categories, onPick }: { categories: NonNullable<BankView['catalogue']>['categories']; onPick: (i: CatalogueItem) => void }) {
  const search = useServerFn(searchItems)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<string>('')
  const [results, setResults] = useState<CatalogueItem[] | null>(null)
  const seq = useRef(0)
  useEffect(() => {
    const n = ++seq.current
    const t = setTimeout(async () => {
      try {
        const r = await search({ data: { q, category: category || null } })
        if (n === seq.current) setResults(r)
      } catch {
        if (n === seq.current) setResults([])
      }
    }, 150)
    return () => clearTimeout(t)
  }, [q, category, search])

  return (
    <div>
      <div className="flex gap-2">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item: gold, p6-lr mag, arclight…" className={input} />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={`${input} w-auto`} aria-label="Category">
          <option value="">All</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-3 max-h-[46vh] overflow-y-auto rounded-lg border border-zinc-800">
        {results === null ? (
          <p className="p-4 text-sm text-zinc-500">Searching…</p>
        ) : results.length === 0 ? (
          <p className="p-4 text-sm text-zinc-500">No items found.</p>
        ) : (
          <ul className="divide-y divide-zinc-800/80">
            {results.map((i) => (
              <li key={i.id}>
                <button onClick={() => onPick(i)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/5">
                  <ItemImage item={i} className="h-10 w-14 shrink-0 rounded" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{i.name}</span>
                    <span className="block truncate text-[11px] text-zinc-500">
                      {categories.find((c) => c.id === i.category)?.label}
                      {i.manufacturer ? ` · ${i.manufacturer}` : ''}
                    </span>
                  </span>
                  <span className="font-mono text-[10px] uppercase text-zinc-500">{i.unit}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function EntryDialog({
  view,
  preset,
  onClose,
  onDone,
}: {
  view: BankView
  preset: { item?: CatalogueItem; kind?: EntryKind; locationId?: string; quality?: number }
  onClose: () => void
  onDone: () => void
}) {
  const record = useServerFn(recordEntry)
  const [item, setItem] = useState<CatalogueItem | undefined>(preset.item)
  const [kind, setKind] = useState<EntryKind>(preset.kind ?? 'deposit')
  const [locationId, setLocationId] = useState(preset.locationId ?? view.locations[0]?.id ?? '')
  const [qty, setQty] = useState('')
  const [quality, setQuality] = useState(preset.quality != null ? String(preset.quality) : '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  if (view.locations.length === 0)
    return (
      <Modal title="Record" onClose={onClose}>
        <p className="text-sm text-zinc-300">Add a bank location first (Locations, at the bottom of the page).</p>
      </Modal>
    )

  // Empty quality means the default (500), like in the ledger.
  const qn = quality.trim() === '' ? DEFAULT_QUALITY : Number(quality)
  const qualityOk = Number.isInteger(qn) && qn >= 0 && qn <= MAX_QUALITY
  const current = item
    ? (view.holdings
        .find((h) => h.item.id === item.id)
        ?.byLocation.find((b) => b.locationId === locationId && b.quality === qn)?.quantity ?? 0)
    : 0
  const n = Number(qty)
  const valid = qualityOk && qty.trim() !== '' && Number.isFinite(n) && n >= 0 && (kind === 'correction' || n > 0)
  const after = !valid ? null : kind === 'deposit' ? current + n : kind === 'withdrawal' ? current - n : n

  return (
    <Modal title={item ? 'Record' : 'Record · pick an item'} onClose={onClose} wide={!item}>
      {!item ? (
        <ItemPicker categories={view.catalogue?.categories ?? []} onPick={setItem} />
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError(null)
            setInfo(null)
            try {
              const res = await record({ data: { kind, itemId: item.id, locationId, quantity: n, quality: quality.trim() || null, note } })
              if (res.entry === null) setInfo('The count already matches: nothing to record.')
              else onDone()
            } catch (err) {
              setError(errText(err))
            } finally {
              setBusy(false)
            }
          }}
        >
          <div className="flex items-center gap-3">
            <ItemImage item={item} className="h-14 w-20 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{item.name}</div>
              <div className="text-[11px] text-zinc-500">{item.manufacturer ?? item.id}</div>
            </div>
            {!preset.item && (
              <button type="button" className={`${ghost} text-zinc-300`} onClick={() => setItem(undefined)}>
                Change
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-full border border-zinc-800 p-1">
            {(['deposit', 'withdrawal', 'correction'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                className={`rounded-full py-1.5 text-xs font-semibold uppercase tracking-wider ${
                  kind === k ? (k === 'withdrawal' ? 'bg-amber-400 text-black' : k === 'correction' ? 'bg-sky-400 text-black' : 'bg-emerald-400 text-black') : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_7rem_1.4fr]">
            <label className="text-sm text-zinc-400">
              {kind === 'correction' ? `Count shown in game (${item.unit.toUpperCase()})` : `Quantity (${item.unit.toUpperCase()})`}
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step={item.unit === 'scu' ? 0.01 : 1}
                autoFocus
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className={`mt-1.5 font-mono ${input}`}
              />
            </label>
            <label className="text-sm text-zinc-400">
              Quality
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_QUALITY}
                step={1}
                placeholder={String(DEFAULT_QUALITY)}
                value={quality}
                onChange={(e) => setQuality(e.target.value)}
                aria-invalid={!qualityOk}
                className={`mt-1.5 font-mono ${input} ${qualityOk ? '' : 'border-red-500/70'}`}
              />
            </label>
            <label className="text-sm text-zinc-400">
              Location
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className={`mt-1.5 ${input}`}>
                {view.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                    {l.system ? ` · ${l.system}` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!qualityOk && <p className="text-sm text-red-400">Quality is a whole number from 0 to 1000 (empty = {DEFAULT_QUALITY}).</p>}
          <div className="rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-xs text-zinc-400">
            On record here{qualityOk ? ` at Q${qn}` : ''}: {fmtQty(current, item.unit)}
            {after !== null && (
              <>
                {'  →  '}
                <span className={after < 0 ? 'text-red-400' : 'text-zinc-100'}>{fmtQty(Math.round(after * 100) / 100, item.unit)}</span>
              </>
            )}
          </div>

          <label className="block text-sm text-zinc-400">
            Note (optional)
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. from the Saturday mining op" className={`mt-1.5 ${input}`} />
          </label>

          {error && <p className="text-sm text-red-400">{error}</p>}
          {info && <p className="text-sm text-sky-300">{info}</p>}
          <button type="submit" disabled={busy || !valid || (after !== null && after < 0)} className={primary}>
            {busy ? 'Saving…' : `${KIND_LABEL[kind]}`}
          </button>
        </form>
      )}
    </Modal>
  )
}

function ItemDialog({
  h,
  locName,
  categoryLabel,
  banker,
  onClose,
  onAction,
  onChange,
}: {
  h: Holding
  locName: Map<string, string>
  categoryLabel: string
  banker: boolean
  onClose: () => void
  onAction: (kind: EntryKind, locationId: string, quality: number) => void
  onChange: () => void
}) {
  const history = useServerFn(getHistory)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    history({ data: { itemId: h.item.id } })
      .then(setEntries)
      .catch(() => setEntries([]))
  }, [h.item.id, h.total, reload, history])

  return (
    <Modal title={categoryLabel} onClose={onClose} wide>
      <div className="grid gap-5 sm:grid-cols-[220px_1fr]">
        <ItemImage item={h.item} className="aspect-[4/3] rounded-lg border border-zinc-800" />
        <div className="min-w-0">
          <div className="text-xl font-semibold">{h.item.name}</div>
          <div className="mt-0.5 text-xs text-zinc-500">
            {[h.item.manufacturer, h.item.size != null ? `Size ${h.item.size}` : null, h.item.grade ? `Grade ${h.item.grade}` : null]
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className="mt-3 font-door text-4xl font-bold tracking-wide text-sky-200">{fmtQty(h.total, h.item.unit)}</div>
          <ul className="mt-3 divide-y divide-zinc-800/80 text-sm">
            {h.byLocation.map((b) => (
              <li key={`${b.locationId}:${b.quality}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex items-center gap-2 text-zinc-300">
                  {locName.get(b.locationId) ?? '?'}
                  <Q q={b.quality} />
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-zinc-100">{fmtQty(b.quantity, h.item.unit)}</span>
                  {banker &&
                    (['deposit', 'withdrawal', 'correction'] as const).map((k) => (
                      <button key={k} className={`${ghost} text-zinc-300`} onClick={() => onAction(k, b.locationId, b.quality)}>
                        {KIND_LABEL[k]}
                      </button>
                    ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <h3 className={`${label} mb-2 mt-6`}>History</h3>
      <EntryList
        entries={entries}
        canVoid={banker}
        showItem={false}
        onChange={() => {
          setReload((r) => r + 1)
          onChange()
        }}
      />
    </Modal>
  )
}

function EntryList({
  entries,
  canVoid,
  showItem,
  onChange,
}: {
  entries: Entry[] | null
  canVoid: boolean
  showItem: boolean
  onChange: () => void
}) {
  const voidFn = useServerFn(voidEntry)
  const [error, setError] = useState<string | null>(null)
  const now = useNow(entries)
  if (entries === null) return <p className="text-sm text-zinc-500">Loading…</p>
  if (entries.length === 0) return <p className="text-sm text-zinc-500">Nothing recorded yet.</p>
  return (
    <>
      {error && <p className="mb-2 text-sm text-red-400">{error}</p>}
      <ul className="divide-y divide-zinc-800/80">
        {entries.map((e) => (
          <li key={e.id} className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm ${e.voidedAt ? 'opacity-45' : ''}`}>
            <div className="min-w-0">
              <span
                className={`mr-2 font-mono text-[10px] uppercase tracking-wider ${
                  e.kind === 'deposit' ? 'text-emerald-400' : e.kind === 'withdrawal' ? 'text-amber-400' : 'text-sky-400'
                }`}
              >
                {KIND_LABEL[e.kind]}
              </span>
              <span className={`font-mono ${e.voidedAt ? 'line-through' : ''}`}>
                {e.delta > 0 ? '+' : ''}
                {fmtQty(e.delta, e.unit)}
              </span>{' '}
              <Q q={e.quality} />
              {showItem && <span className="text-zinc-200"> · {e.itemName}</span>}
              <span className="text-zinc-500"> · {e.locationName}</span>
              {e.note && <div className="truncate text-xs text-zinc-500">“{e.note}”</div>}
              {e.voidedAt && (
                <div className="text-xs text-red-300/80">
                  voided by {e.voidedBy}
                  {e.voidReason ? `: ${e.voidReason}` : ''}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
              <span title={now === null ? undefined : new Date(e.at).toLocaleString()}>
                {e.bankerName} · {now === null ? '…' : fmtRel(e.at - now)}
              </span>
              {canVoid && !e.voidedAt && (
                <button
                  className={`${ghost} text-red-300`}
                  onClick={async () => {
                    const reason = prompt('Void this entry? It stays in the history, crossed out. Reason (optional):')
                    if (reason === null) return
                    setError(null)
                    try {
                      await voidFn({ data: { id: e.id, reason } })
                      onChange()
                    } catch (err) {
                      setError(errText(err))
                    }
                  }}
                >
                  Void
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

function Activity({ initial, canVoid, onChange }: { initial: Entry[]; canVoid: boolean; onChange: () => void }) {
  const history = useServerFn(getHistory)
  const [more, setMore] = useState<Entry[]>([])
  const [done, setDone] = useState(initial.length < 25)
  useEffect(() => {
    setMore([])
    setDone(initial.length < 25)
  }, [initial])
  const all = [...initial, ...more]
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-5">
      <h2 className={`${label} mb-3`}>Recent activity</h2>
      <EntryList entries={all} canVoid={canVoid} showItem onChange={onChange} />
      {!done && all.length > 0 && (
        <button
          className={`${ghost} mt-3 text-zinc-300`}
          onClick={async () => {
            const next = await history({ data: { before: all[all.length - 1].id } })
            setMore((m) => [...m, ...next])
            if (next.length < 50) setDone(true)
          }}
        >
          Load older
        </button>
      )}
    </section>
  )
}

function Locations({
  locations,
  holdings,
  editable,
  onChange,
}: {
  locations: Location[]
  holdings: Holding[]
  editable: boolean
  onChange: () => void
}) {
  const add = useServerFn(addLocation)
  const remove = useServerFn(removeLocation)
  const [name, setName] = useState('')
  const [system, setSystem] = useState('')
  const [error, setError] = useState<string | null>(null)
  const items = (id: string) => holdings.filter((h) => h.byLocation.some((b) => b.locationId === id)).length

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-5">
      <h2 className={`${label} mb-3`}>Locations</h2>
      {locations.length === 0 ? (
        <p className="text-sm text-zinc-500">No bank locations yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-800/80 text-sm">
          {locations.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                {l.name}
                {l.system && <span className="text-zinc-500"> · {l.system}</span>}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-zinc-500">{items(l.id)} items</span>
                {editable && items(l.id) === 0 && (
                  <button
                    className={`${ghost} text-red-300`}
                    onClick={async () => {
                      setError(null)
                      try {
                        await remove({ data: { id: l.id } })
                        onChange()
                      } catch (err) {
                        setError(errText(err))
                      }
                    }}
                  >
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form
          className="mt-4 flex flex-wrap gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            setError(null)
            try {
              await add({ data: { name, system } })
              setName('')
              setSystem('')
              onChange()
            } catch (err) {
              setError(errText(err))
            }
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Starlight Station" className={`${input} min-w-0 flex-[2]`} />
          <input value={system} onChange={(e) => setSystem(e.target.value)} maxLength={30} placeholder="Pyro" className={`${input} min-w-0 flex-1`} />
          <button type="submit" disabled={!name.trim()} className={`${ghost} text-zinc-200`}>
            Add
          </button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
    </section>
  )
}
