import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BankError, BankStore, parseQuality } from './bankStore'

let bank: BankStore
let starlight: string
let levski: string
const who = { bankerId: 'b1', bankerName: 'Vault Keeper' }
const gold = { itemId: 'commodity:Gold', itemName: 'Gold', unit: 'scu' as const }
const mag = { itemId: 'behr_sniper_ballistic_01_mag', itemName: 'P6-LR Magazine (8 cap)', unit: 'pcs' as const }

beforeEach(() => {
  bank = new BankStore(':memory:')
  starlight = bank.addLocation({ name: 'Starlight Station', system: 'Pyro' }).id
  levski = bank.addLocation({ name: 'Levski', system: 'Nyx' }).id
})

describe('locations', () => {
  test('names are unique (case-insensitive) and required', () => {
    expect(() => bank.addLocation({ name: 'starlight station' })).toThrow(BankError)
    expect(() => bank.addLocation({ name: '  ' })).toThrow(BankError)
    expect(bank.listLocations().map((l) => l.name)).toEqual(['Levski', 'Starlight Station'])
  })
  test('a location with history cannot be removed', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 1 })
    expect(() => bank.removeLocation(starlight)).toThrow(BankError)
    bank.removeLocation(levski)
    expect(bank.listLocations()).toHaveLength(1)
  })
})

describe('ledger', () => {
  test('balances are the sum of entries per item and location', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 120 })
    bank.record({ ...gold, ...who, kind: 'withdrawal', locationId: starlight, quantity: 20.5 })
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: levski, quantity: 8 })
    bank.record({ ...mag, ...who, kind: 'deposit', locationId: starlight, quantity: 14 })
    expect(bank.balance(gold.itemId, starlight)).toBe(99.5)
    const rows = bank.balances()
    expect(rows).toHaveLength(3)
    expect(rows).toContainEqual({ ...gold, locationId: starlight, quality: 500, quantity: 99.5 })
    expect(rows).toContainEqual({ ...gold, locationId: levski, quality: 500, quantity: 8 })
    expect(rows).toContainEqual({ ...mag, locationId: starlight, quality: 500, quantity: 14 })
    expect(rows.map((r) => r.itemName)).toEqual(['Gold', 'Gold', 'P6-LR Magazine (8 cap)'])
  })

  test('withdrawals cannot exceed the balance', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 10 })
    expect(() => bank.record({ ...gold, ...who, kind: 'withdrawal', locationId: starlight, quantity: 10.01 })).toThrow(/Only 10 SCU of quality 500/)
  })

  test('a correction records the difference to the counted total', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 120 })
    const fix = bank.record({ ...gold, ...who, kind: 'correction', locationId: starlight, quantity: 117, note: 'recount' })!
    expect(fix.delta).toBe(-3)
    expect(bank.balance(gold.itemId, starlight)).toBe(117)
    expect(bank.record({ ...gold, ...who, kind: 'correction', locationId: starlight, quantity: 117 })).toBeNull()
    bank.record({ ...gold, ...who, kind: 'correction', locationId: starlight, quantity: 0 })
    expect(bank.balances()).toEqual([])
  })

  test('input validation', () => {
    const base = { ...mag, ...who, locationId: starlight }
    expect(() => bank.record({ ...base, kind: 'deposit', quantity: 1.5 })).toThrow(/whole number/)
    expect(() => bank.record({ ...base, kind: 'deposit', quantity: 0 })).toThrow(/more than 0/)
    expect(() => bank.record({ ...base, kind: 'deposit', quantity: -1 })).toThrow(BankError)
    expect(() => bank.record({ ...base, kind: 'deposit', quantity: Number.NaN })).toThrow(BankError)
    expect(() => bank.record({ ...base, kind: 'deposit', quantity: 1, locationId: 'nope' })).toThrow(/Unknown location/)
  })

  test('voiding removes an entry from balances but keeps it in history', () => {
    const e = bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 50 })!
    const v = bank.voidEntry(e.id, 'Vault Keeper', 'wrong station')
    expect(v.voidedAt).not.toBeNull()
    expect(v.voidReason).toBe('wrong station')
    expect(bank.balance(gold.itemId, starlight)).toBe(0)
    expect(bank.history()).toHaveLength(1)
    expect(() => bank.voidEntry(e.id, 'x')).toThrow(/already voided/)
  })

  test('voiding a deposit that was already withdrawn is refused', () => {
    const dep = bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 50 })!
    bank.record({ ...gold, ...who, kind: 'withdrawal', locationId: starlight, quantity: 40 })
    expect(() => bank.voidEntry(dep.id, 'x')).toThrow(/negative balance/)
  })

  test('history is newest first and filterable', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 1, at: 1 })
    bank.record({ ...mag, ...who, kind: 'deposit', locationId: levski, quantity: 2, at: 2 })
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: levski, quantity: 3, at: 3 })
    expect(bank.history().map((e) => e.delta)).toEqual([3, 2, 1])
    expect(bank.history({ itemId: gold.itemId }).map((e) => e.delta)).toEqual([3, 1])
    expect(bank.history({ locationId: levski }).map((e) => e.locationName)).toEqual(['Levski', 'Levski'])
    const [newest] = bank.history({ limit: 1 })
    expect(bank.history({ before: newest.id }).map((e) => e.delta)).toEqual([2, 1])
  })
})

describe('quality', () => {
  test('empty or missing means 500; otherwise a whole number 0-1000', () => {
    expect(parseQuality(undefined)).toBe(500)
    expect(parseQuality(null)).toBe(500)
    expect(parseQuality('')).toBe(500)
    expect(parseQuality('  ')).toBe(500)
    expect(parseQuality('900')).toBe(900)
    expect(parseQuality(0)).toBe(0)
    expect(parseQuality(1000)).toBe(1000)
    for (const bad of [-1, 1001, 12.5, 'abc']) expect(() => parseQuality(bad)).toThrow(BankError)
  })

  test('each quality is its own stack', () => {
    bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 100 })
    const hq = bank.record({ ...gold, ...who, kind: 'deposit', locationId: starlight, quantity: 20, quality: '900' })!
    expect(hq.quality).toBe(900)
    expect(bank.balance(gold.itemId, starlight)).toBe(100)
    expect(bank.balance(gold.itemId, starlight, 900)).toBe(20)
    expect(() => bank.record({ ...gold, ...who, kind: 'withdrawal', locationId: starlight, quantity: 21, quality: 900 })).toThrow(/quality 900/)
    bank.record({ ...gold, ...who, kind: 'correction', locationId: starlight, quantity: 18, quality: 900 })
    expect(bank.balances().map((b) => [b.quality, b.quantity])).toEqual([
      [900, 18],
      [500, 100],
    ])
    expect(bank.history()[0].quality).toBe(900)
  })

  test('a V1 ledger (no quality column) is upgraded with quality 500', () => {
    const path = join(tmpdir(), `bank-v1-${crypto.randomUUID()}.sqlite`)
    const v1 = new Database(path, { create: true })
    v1.exec(`
      CREATE TABLE locations (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, system TEXT, created_at INTEGER NOT NULL);
      CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
        item_name TEXT NOT NULL, unit TEXT NOT NULL, location_id TEXT NOT NULL REFERENCES locations(id), delta_centi INTEGER NOT NULL,
        banker_id TEXT NOT NULL, banker_name TEXT NOT NULL, note TEXT, voided_at INTEGER, voided_by TEXT, void_reason TEXT);
      INSERT INTO locations VALUES ('L', 'Starlight', 'Pyro', 1);
      INSERT INTO entries (at, kind, item_id, item_name, unit, location_id, delta_centi, banker_id, banker_name)
        VALUES (1, 'deposit', 'commodity:Gold', 'Gold', 'scu', 'L', 12000, 'b', 'B');
    `)
    v1.close()
    const upgraded = new BankStore(path)
    try {
      expect(upgraded.balances()).toEqual([{ ...gold, locationId: 'L', quality: 500, quantity: 120 }])
    } finally {
      upgraded.close()
      for (const f of [path, `${path}-wal`, `${path}-shm`]) rmSync(f, { force: true })
    }
  })
})
