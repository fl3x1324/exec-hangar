import { Database } from 'bun:sqlite'
import { DEFAULT_QUALITY, MAX_QUALITY } from '#/core/quality'

/**
 * Org bank ledger (SQLite). Balances are never stored: they are the sum of
 * non-voided entries per item and location, so every change keeps its
 * who/when/why. Mistakes are voided, not deleted.
 *
 * Quantities are stored as integer hundredths (0.01 SCU precision; pieces
 * must be whole numbers) to avoid float drift.
 *
 * Quality (0–1000, default 500) is part of what a stack is: 100 SCU of Q500
 * gold and 20 SCU of Q900 gold are separate balances, like in game.
 */

export { DEFAULT_QUALITY, MAX_QUALITY }

/** Quality from user input: empty/missing → 500; otherwise a whole number 0–1000. */
export function parseQuality(q: number | string | null | undefined): number {
  if (q == null || (typeof q === 'string' && q.trim() === '')) return DEFAULT_QUALITY
  const n = Number(q)
  if (!Number.isInteger(n) || n < 0 || n > MAX_QUALITY) throw new BankError('Quality must be a whole number from 0 to 1000.')
  return n
}

export type EntryKind = 'deposit' | 'withdrawal' | 'correction'
export type Unit = 'scu' | 'pcs'

export interface Location {
  id: string
  name: string
  system: string | null
  createdAt: number
}

export interface Balance {
  itemId: string
  itemName: string
  unit: Unit
  locationId: string
  quality: number
  quantity: number
}

export interface Entry {
  id: number
  at: number
  kind: EntryKind
  itemId: string
  itemName: string
  unit: Unit
  locationId: string
  locationName: string
  quality: number
  /** Signed change: + for deposits, − for withdrawals, either for corrections. */
  delta: number
  bankerId: string
  bankerName: string
  note: string | null
  voidedAt: number | null
  voidedBy: string | null
  voidReason: string | null
}

export interface RecordInput {
  kind: EntryKind
  itemId: string
  itemName: string
  unit: Unit
  locationId: string
  /** Amount moved; for a correction, the counted total now in the game. */
  quantity: number
  /** 0–1000; empty or missing means 500. */
  quality?: number | string | null
  bankerId: string
  bankerName: string
  note?: string | null
  at?: number
}

export class BankError extends Error {}

const MAX_QTY = 1_000_000_000
const toCenti = (q: number) => Math.round(q * 100)
const fromCenti = (c: number) => c / 100
const clean = (s: string | null | undefined, max: number) => {
  const v = (s ?? '').trim().replace(/\s+/g, ' ')
  return v ? v.slice(0, max) : null
}

export class BankStore {
  readonly db: Database

  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true })
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS locations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        system TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('deposit', 'withdrawal', 'correction')),
        item_id TEXT NOT NULL,
        item_name TEXT NOT NULL,
        unit TEXT NOT NULL CHECK (unit IN ('scu', 'pcs')),
        location_id TEXT NOT NULL REFERENCES locations(id),
        delta_centi INTEGER NOT NULL,
        banker_id TEXT NOT NULL,
        banker_name TEXT NOT NULL,
        note TEXT,
        voided_at INTEGER,
        voided_by TEXT,
        void_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS entries_item_location ON entries(item_id, location_id);
      CREATE INDEX IF NOT EXISTS entries_at ON entries(at);
    `)
    // v2: quality per stack (ledgers from V1 get the default).
    const cols = this.db.query('PRAGMA table_info(entries)').all() as { name: string }[]
    if (!cols.some((c) => c.name === 'quality'))
      this.db.exec(`ALTER TABLE entries ADD COLUMN quality INTEGER NOT NULL DEFAULT ${DEFAULT_QUALITY}`)
  }

  close() {
    this.db.close()
  }

  listLocations(): Location[] {
    return this.db
      .query('SELECT id, name, system, created_at AS createdAt FROM locations ORDER BY name COLLATE NOCASE')
      .all() as Location[]
  }

  addLocation(input: { name: string; system?: string | null }): Location {
    const name = clean(input.name, 60)
    if (!name) throw new BankError('Location name is required.')
    if (this.db.query('SELECT 1 FROM locations WHERE name = ?').get(name))
      throw new BankError(`Location "${name}" already exists.`)
    const loc: Location = { id: crypto.randomUUID(), name, system: clean(input.system, 30), createdAt: Date.now() }
    this.db.query('INSERT INTO locations (id, name, system, created_at) VALUES (?, ?, ?, ?)').run(loc.id, loc.name, loc.system, loc.createdAt)
    return loc
  }

  /** Locations can only be removed while nothing was ever recorded there. */
  removeLocation(id: string) {
    if (this.db.query('SELECT 1 FROM entries WHERE location_id = ? LIMIT 1').get(id))
      throw new BankError('This location has ledger entries and cannot be removed.')
    this.db.query('DELETE FROM locations WHERE id = ?').run(id)
  }

  private balanceCenti(itemId: string, locationId: string, quality: number): number {
    const row = this.db
      .query(
        'SELECT COALESCE(SUM(delta_centi), 0) AS c FROM entries WHERE item_id = ? AND location_id = ? AND quality = ? AND voided_at IS NULL',
      )
      .get(itemId, locationId, quality) as { c: number }
    return row.c
  }

  balance(itemId: string, locationId: string, quality: number = DEFAULT_QUALITY): number {
    return fromCenti(this.balanceCenti(itemId, locationId, quality))
  }

  /** Every item/location with a non-zero balance. */
  balances(): Balance[] {
    const rows = this.db
      .query(
        `SELECT item_id AS itemId,
                (SELECT item_name FROM entries e2 WHERE e2.item_id = e.item_id ORDER BY id DESC LIMIT 1) AS itemName,
                (SELECT unit FROM entries e2 WHERE e2.item_id = e.item_id ORDER BY id DESC LIMIT 1) AS unit,
                location_id AS locationId,
                quality,
                SUM(delta_centi) AS c
         FROM entries e WHERE voided_at IS NULL
         GROUP BY item_id, location_id, quality HAVING c != 0
         ORDER BY itemName COLLATE NOCASE, quality DESC`,
      )
      .all() as (Omit<Balance, 'quantity'> & { c: number })[]
    return rows.map(({ c, ...r }) => ({ ...r, quantity: fromCenti(c) }))
  }

  /** Validates and appends one entry. Returns null when a correction changes nothing. */
  record(input: RecordInput): Entry | null {
    const q = input.quantity
    if (!Number.isFinite(q) || q < 0 || q > MAX_QTY) throw new BankError('Quantity must be a number between 0 and 1,000,000,000.')
    if (input.unit === 'pcs' && !Number.isInteger(q)) throw new BankError('Pieces must be a whole number.')
    if (input.kind !== 'correction' && q === 0) throw new BankError('Quantity must be more than 0.')
    if (!this.db.query('SELECT 1 FROM locations WHERE id = ?').get(input.locationId)) throw new BankError('Unknown location.')
    const itemId = clean(input.itemId, 200)
    const itemName = clean(input.itemName, 200)
    if (!itemId || !itemName) throw new BankError('Item is required.')
    const quality = parseQuality(input.quality)

    const tx = this.db.transaction(() => {
      const current = this.balanceCenti(itemId, input.locationId, quality)
      let delta: number
      if (input.kind === 'deposit') delta = toCenti(q)
      else if (input.kind === 'withdrawal') {
        delta = -toCenti(q)
        if (current + delta < 0)
          throw new BankError(
            `Only ${fromCenti(current)} ${input.unit.toUpperCase()} of quality ${quality} on record here. Record a correction if the game shows more.`,
          )
      } else {
        delta = toCenti(q) - current
        if (delta === 0) return null
      }
      const at = input.at ?? Date.now()
      const note = clean(input.note, 500)
      const res = this.db
        .query(
          `INSERT INTO entries (at, kind, item_id, item_name, unit, location_id, quality, delta_centi, banker_id, banker_name, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(at, input.kind, itemId, itemName, input.unit, input.locationId, quality, delta, input.bankerId, input.bankerName, note)
      return this.entry(Number(res.lastInsertRowid))
    })
    return tx()
  }

  /** Marks an entry as a mistake. Refused if it would leave a negative balance. */
  voidEntry(id: number, by: string, reason?: string | null): Entry {
    const tx = this.db.transaction(() => {
      const row = this.db.query('SELECT item_id, location_id, quality, delta_centi, voided_at FROM entries WHERE id = ?').get(id) as
        | { item_id: string; location_id: string; quality: number; delta_centi: number; voided_at: number | null }
        | null
      if (!row) throw new BankError('Entry not found.')
      if (row.voided_at) throw new BankError('Entry is already voided.')
      if (this.balanceCenti(row.item_id, row.location_id, row.quality) - row.delta_centi < 0)
        throw new BankError('Voiding this would leave a negative balance. Void the later withdrawals first, or record a correction.')
      this.db.query('UPDATE entries SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?').run(Date.now(), by, clean(reason, 200), id)
      return this.entry(id)!
    })
    return tx()
  }

  entry(id: number): Entry | null {
    return (this.history({ id, limit: 1 })[0] as Entry | undefined) ?? null
  }

  /** Newest first. */
  history(filter: { id?: number; itemId?: string; locationId?: string; before?: number; limit?: number } = {}): Entry[] {
    const where: string[] = []
    const args: (string | number)[] = []
    if (filter.id != null) (where.push('e.id = ?'), args.push(filter.id))
    if (filter.itemId) (where.push('e.item_id = ?'), args.push(filter.itemId))
    if (filter.locationId) (where.push('e.location_id = ?'), args.push(filter.locationId))
    if (filter.before != null) (where.push('e.id < ?'), args.push(filter.before))
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 500)
    const rows = this.db
      .query(
        `SELECT e.id, e.at, e.kind, e.item_id AS itemId, e.item_name AS itemName, e.unit, e.location_id AS locationId,
                l.name AS locationName, e.quality, e.delta_centi AS c, e.banker_id AS bankerId, e.banker_name AS bankerName,
                e.note, e.voided_at AS voidedAt, e.voided_by AS voidedBy, e.void_reason AS voidReason
         FROM entries e JOIN locations l ON l.id = e.location_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY e.id DESC LIMIT ${limit}`,
      )
      .all(...args) as (Omit<Entry, 'delta'> & { c: number })[]
    return rows.map(({ c, ...r }) => ({ ...r, delta: fromCenti(c) }))
  }
}
