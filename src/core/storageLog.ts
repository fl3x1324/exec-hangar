/**
 * Game.log → personal storage moves (what went into or out of a station's
 * storage, when, and how many). Pure, no I/O: feed it lines, one file at a
 * time.
 *
 * What the game logs (4.x), per inventory request N:
 *   <Add Inventory Management Move> New Request[N] Player[P] Type[T] SourceInventory[S] TargetInventory[D] ItemClass[C] StoredEntity[E]
 *   <Inventory Mgmt Request Queued> Queued Request[N] Type[T] ... Source[C] amount[A] ... Item[E]
 *   <Player Inventory Request Complete> Request[N] ... Type[T] Result[Succeed|Failed] Item[entity id]
 *   <Inventory Request Completed> Request[N] Player[P] Result[succeed|failed]
 * Inventories are "<owner>:Location:<id>" (station storage), "<id>:Container:0"
 * (backpack, armour, crate...) or INVALID.
 *
 * Into storage:  Move  Container → Location        (amount = items moved)
 *                Store  hands/back → Location       (one item)
 * Out of storage: Move  Location → Container
 *                Interaction from Location          (equip / carry: one item)
 *                Drop  from Location
 * A bulk move (several items selected) lists every class and no amounts.
 *
 * Storage ids are numbers; the readable code (e.g. RR_P3_LEO) appears when a
 * storage terminal is opened: <RequestLocationInventory> ... Location[CODE]
 * followed by <Query Inventory> ... Inventory[owner:Location:<id>].
 *
 * Not logged: quality, item contents of crates, freight elevator cargo.
 */

export type StorageDir = 'in' | 'out'
export type StorageVia = 'move' | 'store' | 'equip' | 'drop'

export interface StorageEvent {
  /** ISO time from the log line. */
  at: string
  player: string
  dir: StorageDir
  locationId: string
  itemClass: string
  /** Items moved; null when the game didn't say (bulk moves). */
  amount: number | null
  /** The item's own id, when logged (stored or equipped single items). */
  entityId: string | null
  via: StorageVia
}

interface InvRef {
  kind: string
  id: string
}

interface Pending {
  at: string
  player: string
  type: string
  src: InvRef | null
  dst: InvRef | null
  classes: string[]
  amount: number | null
  entityId: string | null
  failed: boolean
}

const TS = /^<(\d{4}-\d\d-\d\dT[\d:.]+Z)>/
const ADD =
  /<Add Inventory Management Move> New Request\[(\d+)\] Player\[([^\]]*)\] Type\[(\w+)\] SourceInventory\[([^\]]*)\] TargetInventory\[([^\]]*)\] ItemClass\[(.*?)\] StoredEntity\[([^\]]*)\]/
const QUEUED =
  /<Inventory Mgmt Request Queued> Queued Request\[(\d+)\] Type\[(\w+)\] for '[^']*' \[\d+\] Source Inventory\[([^\]]*)\] Target Inventory\[([^\]]*)\]\. Source\[([^\]]*)\] amount\[(\d+)\].*? Item\[([^\]]*)\]/
const PLAYER_DONE = /<Player Inventory Request Complete> Request\[(\d+)\] for '[^']*' \[\d+\] Type\[\w+\] Result\[(\w+)\] Item\[(\d+)\]/
const DONE = /<Inventory Request Completed> Request\[(\d+)\] Player\[[^\]]*\] Result\[(\w+)\]/
const OPEN_LOCATION = /<RequestLocationInventory> Player\[[^\]]*\] requested inventory for Location\[([^\]]+)\]/
const QUERY_LOCATION = /<Query Inventory> Request\[\d+\] Inventory\[\d+:Location:(\d+)\]/

const TRACKED = new Set(['Move', 'Store', 'Interaction', 'Drop'])

function inv(s: string): InvRef | null {
  const m = /^\d+:(\w+):(\d+)$/.exec(s)
  return m ? { kind: own(m[1]), id: own(m[2]) } : null
}

const isLocation = (r: InvRef | null): r is InvRef => r?.kind === 'Location'

/**
 * A standalone copy of a string. Substrings of a log line keep the whole read
 * buffer alive in JavaScriptCore, so anything the parser keeps is copied.
 */
const own = (s: string): string => JSON.parse(JSON.stringify(s))

/** "volt_smg_energy_01_tint02_959822644232" → "959822644232" */
function entityIdOf(s: string): string | null {
  const id = /_(\d{6,})$/.exec(s)?.[1]
  return id ? own(id) : null
}

/** "Drink_bottle_a" or "[a] [b] " (bulk move) → class names. */
function classesOf(s: string): string[] {
  if (s.includes('[')) return [...s.matchAll(/\[([^\]\s]+)\]/g)].map((m) => m[1])
  const c = s.trim()
  return c ? [c] : []
}

export class StorageLogParser {
  readonly events: StorageEvent[] = []
  /** Storage id → location code, e.g. "848868938" → "RR_P3_LEO". */
  readonly locations = new Map<string, string>()
  private pending = new Map<number, Pending>()
  private openedCode: string | null = null

  /** Call before each new log file: request numbers restart per game session. */
  startFile() {
    this.pending.clear()
    this.openedCode = null
  }

  /** Cheap pre-check so whole log files can be streamed through quickly. */
  static relevant(line: string): boolean {
    return line.includes('Inventory') || line.includes('Request')
  }

  feed(line: string) {
    if (!StorageLogParser.relevant(line)) return
    let m: RegExpExecArray | null

    if ((m = ADD.exec(line))) {
      const type = m[3]
      if (!TRACKED.has(type)) return
      const at = TS.exec(line)?.[1]
      if (!at) return
      this.pending.set(Number(m[1]), {
        at: own(at),
        player: own(m[2]),
        type: own(type),
        src: inv(m[4]),
        dst: inv(m[5]),
        classes: classesOf(m[6]).map(own),
        amount: null,
        entityId: entityIdOf(m[7]),
        failed: false,
      })
      return
    }
    if ((m = QUEUED.exec(line))) {
      const p = this.pending.get(Number(m[1]))
      if (!p || p.type !== m[2]) return
      const src = inv(m[3])
      const dst = inv(m[4])
      // Store requests name the storage as their source in the first line and as the target here.
      if (p.type === 'Store' && isLocation(dst)) p.dst = dst
      else if (p.type !== 'Store') {
        p.src ??= src
        p.dst ??= dst
      }
      if (m[5] !== 'NULL' && p.classes.length <= 1) {
        p.amount = Number(m[6])
        if (!p.classes.length) p.classes = [own(m[5])]
      }
      p.entityId ??= entityIdOf(m[7])
      return
    }
    if ((m = PLAYER_DONE.exec(line))) {
      const p = this.pending.get(Number(m[1]))
      if (!p) return
      if (m[2] !== 'Succeed') p.failed = true
      else if (p.type === 'Interaction' && m[3] !== '0') p.entityId = own(m[3])
      return
    }
    if ((m = DONE.exec(line))) {
      const id = Number(m[1])
      const p = this.pending.get(id)
      if (!p) return
      this.pending.delete(id)
      if (!p.failed && m[2] === 'succeed') this.commit(p)
      return
    }
    if ((m = OPEN_LOCATION.exec(line))) {
      this.openedCode = own(m[1])
      return
    }
    if (this.openedCode && (m = QUERY_LOCATION.exec(line))) {
      this.locations.set(own(m[1]), this.openedCode)
      this.openedCode = null
    }
  }

  private commit(p: Pending) {
    const out = (via: StorageVia, loc: InvRef) => this.push(p, 'out', via, loc)
    const into = (via: StorageVia, loc: InvRef) => this.push(p, 'in', via, loc)
    switch (p.type) {
      case 'Move':
        if (isLocation(p.src) && isLocation(p.dst) && p.src.id === p.dst.id) return
        if (isLocation(p.src)) out('move', p.src)
        if (isLocation(p.dst)) into('move', p.dst)
        return
      case 'Store':
        // The first line lists the storage as "source" for stores into a station.
        if (isLocation(p.dst)) into('store', p.dst)
        else if (isLocation(p.src) && !p.dst) into('store', p.src)
        return
      case 'Interaction':
        if (isLocation(p.src)) out('equip', p.src)
        return
      case 'Drop':
        if (isLocation(p.src)) out('drop', p.src)
    }
  }

  private push(p: Pending, dir: StorageDir, via: StorageVia, loc: InvRef) {
    const single = p.classes.length === 1
    for (const itemClass of p.classes) {
      this.events.push({
        at: p.at,
        player: p.player,
        dir,
        locationId: loc.id,
        itemClass,
        amount: single ? (via === 'move' || via === 'drop' ? (p.amount ?? null) : 1) : null,
        entityId: single ? p.entityId : null,
        via,
      })
    }
  }
}

export interface Holding {
  player: string
  locationId: string
  itemClass: string
  /** Net count from the logs (never below 0). */
  quantity: number
  /** Some of it arrived in a bulk move with no count logged. */
  uncertain: boolean
  /** More was taken out than the logs saw going in (older logs missing). */
  missingHistory: boolean
  lastAt: string
  lastDir: StorageDir
  /** Still there as far as the logs show. */
  stored: boolean
  events: StorageEvent[]
}

/** Replays events (any order) into per player/location/item holdings, newest activity first. */
export function buildHoldings(events: readonly StorageEvent[]): Holding[] {
  const sorted = [...events].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const map = new Map<string, Holding>()
  for (const e of sorted) {
    const key = `${e.player}\u0000${e.locationId}\u0000${e.itemClass}`
    let h = map.get(key)
    if (!h) {
      h = { player: e.player, locationId: e.locationId, itemClass: e.itemClass, quantity: 0, uncertain: false, missingHistory: false, lastAt: e.at, lastDir: e.dir, stored: false, events: [] }
      map.set(key, h)
    }
    if (e.dir === 'in') {
      if (e.amount == null) h.uncertain = true
      else h.quantity += e.amount
    } else if (e.amount == null) {
      // Bulk moves take whole stacks.
      h.quantity = 0
      h.uncertain = false
    } else {
      h.quantity -= e.amount
      if (h.quantity < 0) {
        if (!h.uncertain) h.missingHistory = true
        h.quantity = 0
      }
    }
    h.lastAt = e.at
    h.lastDir = e.dir
    h.stored = h.quantity > 0 || h.uncertain
    h.events.push(e)
  }
  return [...map.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0))
}
