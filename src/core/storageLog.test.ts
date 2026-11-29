import { describe, expect, test } from 'bun:test'
import { buildHoldings, StorageLogParser, type StorageEvent } from './storageLog'

// Line shapes copied from real 4.x Game.log files (player and ids changed).
const T = (s: string) => `<2026-11-29T${s}Z> [Notice] `
const TEAM = ' [Team_CoreGameplayFeatures][Inventory]'
const STATION = '1000:Location:848868938'
const BACKPACK = '947053618668:Container:0'

const add = (t: string, n: number, type: string, src: string, dst: string, cls: string, stored = 'NULL') =>
  `${T(t)}<Add Inventory Management Move> New Request[${n}] Player[TestPilot] Type[${type}] SourceInventory[${src}] TargetInventory[${dst}] ItemClass[${cls}] StoredEntity[${stored}] LocallyDetached[No] LocalAttached[NULL, ] PendingMoves[1, ] Caller[CSCLocalPlayerPersonalThoughtComponent::X]${TEAM}`
const queued = (t: string, n: number, type: string, src: string, dst: string, cls: string, amount: number, item = 'NONE') =>
  `${T(t)}<Inventory Mgmt Request Queued> Queued Request[${n}] Type[${type}] for 'TestPilot' [1000] Source Inventory[${src}] Target Inventory[${dst}]. Source[${cls}] amount[${amount}] rank[abc]. Target[NULL] amount[0] rank[def]. Item[${item}] action[None]. RequestInProgress[0] CurrentProcess[]${TEAM}`
const playerDone = (t: string, n: number, type: string, result = 'Succeed', item = '0') =>
  `${T(t)}<Player Inventory Request Complete> Request[${n}] for 'TestPilot' [1000] Type[${type}] Result[${result}] Item[${item}] CanLockQueue[Yes].${TEAM}`
const done = (t: string, n: number, result = 'succeed') =>
  `${T(t)}<Inventory Request Completed> Request[${n}] Player[TestPilot] Result[${result}] Elapsed[1.6] PendingMoves[1]${TEAM}`

function parse(lines: string[]) {
  const p = new StorageLogParser()
  p.startFile()
  for (const l of lines) p.feed(l)
  return p
}

describe('StorageLogParser', () => {
  test('moving 2 bottles from a backpack into station storage is a deposit of 2', () => {
    const p = parse([
      add('19:03:01.000', 8, 'Move', BACKPACK, STATION, 'Drink_bottle_cruz_01_dark_a'),
      queued('19:03:01.001', 8, 'Move', BACKPACK, STATION, 'Drink_bottle_cruz_01_dark_a', 2),
      playerDone('19:03:03.000', 8, 'Move'),
      done('19:03:03.001', 8),
    ])
    expect(p.events).toEqual([
      { at: '2026-11-29T19:03:01.000Z', player: 'TestPilot', dir: 'in', locationId: '848868938', itemClass: 'Drink_bottle_cruz_01_dark_a', amount: 2, entityId: null, via: 'move' },
    ])
  })

  test('storing a weapon from the back slot records the item and its id', () => {
    const smg = 'volt_smg_energy_01_tint02'
    const p = parse([
      add('19:04:28.944', 20, 'Store', STATION, 'INVALID', smg, `${smg}_959822644232`),
      queued('19:04:28.947', 20, 'Store', 'INVALID', STATION, 'NULL', 0, `${smg}_959822644232`),
      done('19:04:30.000', 20),
    ])
    expect(p.events).toHaveLength(1)
    expect(p.events[0]).toMatchObject({ dir: 'in', via: 'store', itemClass: smg, amount: 1, entityId: '959822644232', locationId: '848868938' })
  })

  test('storing into a backpack is not a storage move', () => {
    const p = parse([
      add('10:00:00.000', 3, 'Store', BACKPACK, 'INVALID', 'arma_barrel_comp_s2', 'arma_barrel_comp_s2_816932068668'),
      queued('10:00:00.001', 3, 'Store', 'INVALID', BACKPACK, 'NULL', 0, 'arma_barrel_comp_s2_816932068668'),
      done('10:00:01.000', 3),
    ])
    expect(p.events).toEqual([])
  })

  test('withdrawals: move to a backpack, equip from storage, drop from storage', () => {
    const p = parse([
      add('10:00:00.000', 27, 'Move', STATION, BACKPACK, 'none_rifle_multi_01_mag'),
      queued('10:00:00.001', 27, 'Move', STATION, BACKPACK, 'none_rifle_multi_01_mag', 69),
      done('10:00:01.000', 27),
      add('10:01:00.000', 369, 'Interaction', STATION, 'INVALID', 'grin_multitool_01_reward01'),
      queued('10:01:00.001', 369, 'Interaction', STATION, 'INVALID', 'grin_multitool_01_reward01', 1),
      playerDone('10:01:01.000', 369, 'Interaction', 'Succeed', '860244510892'),
      done('10:01:01.001', 369),
      add('10:02:00.000', 40, 'Drop', STATION, 'INVALID', 'Drink_bottle_cruz_01_lux_a'),
      queued('10:02:00.001', 40, 'Drop', STATION, 'INVALID', 'Drink_bottle_cruz_01_lux_a', 3),
      done('10:02:01.000', 40),
    ])
    expect(p.events.map((e) => [e.dir, e.via, e.amount, e.entityId])).toEqual([
      ['out', 'move', 69, null],
      ['out', 'equip', 1, '860244510892'],
      ['out', 'drop', 3, null],
    ])
  })

  test('a bulk move lists every class with no amount', () => {
    const p = parse([
      add('10:00:00.000', 43, 'Move', BACKPACK, STATION, '[none_rifle_multi_01_mag] [crlf_medgun_vial_01] '),
      queued('10:00:00.001', 43, 'Move', BACKPACK, STATION, 'NULL', 0),
      done('10:00:01.000', 43),
    ])
    expect(p.events.map((e) => [e.itemClass, e.amount])).toEqual([
      ['none_rifle_multi_01_mag', null],
      ['crlf_medgun_vial_01', null],
    ])
  })

  test('failed and unfinished requests are ignored', () => {
    const p = parse([
      add('10:00:00.000', 68, 'Store', STATION, 'INVALID', 'x_gun', 'x_gun_123456789'),
      queued('10:00:00.001', 68, 'Store', 'INVALID', STATION, 'NULL', 0, 'x_gun_123456789'),
      playerDone('10:00:01.000', 68, 'Store', 'Failed'),
      done('10:00:01.001', 68),
      add('10:01:00.000', 69, 'Move', BACKPACK, STATION, 'y_item'),
      queued('10:01:00.001', 69, 'Move', BACKPACK, STATION, 'y_item', 1),
    ])
    expect(p.events).toEqual([])
  })

  test('splitting or stacking inside the same storage is not a move', () => {
    const p = parse([
      add('10:00:00.000', 28, 'Move', STATION, STATION, 'Drink_bottle_cruz_01_lux_a'),
      queued('10:00:00.001', 28, 'Move', STATION, STATION, 'Drink_bottle_cruz_01_lux_a', 5),
      done('10:00:01.000', 28),
    ])
    expect(p.events).toEqual([])
  })

  test('learns storage codes when a terminal is opened', () => {
    const p = parse([
      `${T('18:55:22.100')}<RequestLocationInventory> Player[TestPilot] requested inventory for Location[RR_P3_LEO]${TEAM}`,
      `${T('18:55:22.101')}<Query Inventory> Request[4] Inventory[1000:Location:848868938]${TEAM}`,
      `${T('18:55:23.000')}<Query Inventory> Request[5] Inventory[1000:Location:111]${TEAM}`,
    ])
    expect([...p.locations]).toEqual([['848868938', 'RR_P3_LEO']])
  })

  test('request numbers restart with each file', () => {
    const p = new StorageLogParser()
    p.startFile()
    p.feed(add('10:00:00.000', 1, 'Move', BACKPACK, STATION, 'a'))
    p.startFile()
    p.feed(done('10:00:01.000', 1))
    expect(p.events).toEqual([])
  })
})

describe('buildHoldings', () => {
  const ev = (at: string, dir: 'in' | 'out', amount: number | null, itemClass = 'bottle', locationId = 'L1'): StorageEvent => ({
    at: `2026-11-29T${at}Z`,
    player: 'TestPilot',
    dir,
    locationId,
    itemClass,
    amount,
    entityId: null,
    via: 'move',
  })

  test('nets deposits and withdrawals per location and item', () => {
    const [h, other] = buildHoldings([ev('10:00', 'in', 5), ev('11:00', 'out', 2), ev('09:00', 'in', 1, 'bottle', 'L2')])
    expect(h).toMatchObject({ locationId: 'L1', quantity: 3, stored: true, uncertain: false, missingHistory: false, lastDir: 'out' })
    expect(h.events.map((e) => e.amount)).toEqual([5, 2])
    expect(other).toMatchObject({ locationId: 'L2', quantity: 1, stored: true })
  })

  test('everything taken out → no longer stored', () => {
    const [h] = buildHoldings([ev('10:00', 'in', 2), ev('11:00', 'out', 2)])
    expect(h).toMatchObject({ quantity: 0, stored: false })
  })

  test('taking out more than was seen going in flags missing history', () => {
    const [h] = buildHoldings([ev('10:00', 'in', 1), ev('11:00', 'out', 4)])
    expect(h).toMatchObject({ quantity: 0, stored: false, missingHistory: true })
  })

  test('bulk deposits are stored with an unknown count until a bulk withdrawal', () => {
    const [a] = buildHoldings([ev('10:00', 'in', null), ev('10:30', 'out', 1)])
    expect(a).toMatchObject({ quantity: 0, uncertain: true, stored: true, missingHistory: false })
    const [b] = buildHoldings([ev('10:00', 'in', null), ev('11:00', 'out', null)])
    expect(b).toMatchObject({ quantity: 0, uncertain: false, stored: false })
  })
})
