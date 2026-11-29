/**
 * Readable names for Game.log codes: item class names ("volt_smg_energy_01_tint02")
 * and storage location codes ("RR_P3_LEO"). Pure lookups over a prebuilt name
 * table (see scripts/build-finder.ts): the bank catalogue (Star Citizen Wiki)
 * plus a slice of the game's own localization (Data.p4k global.ini).
 *
 * The location codes the inventory system logs are not localization keys
 * themselves, so they are matched by rules, then by a fuzzy search among the
 * place names of the same planet, then shown as tidied-up codes.
 */

export interface NameTable {
  /** Catalogue items by lower-case class name: [name, category, image index or -1]. */
  items: Record<string, [string, string, number]>
  /** Localized item names by lower-case class name (from item_Name* keys). */
  itemText: Record<string, string>
  /** Localized place names by lower-case key (systems, planets, stations, outposts...). */
  places: Record<string, string>
  /** Category id → [label, image index or -1]. */
  categories: Record<string, [string, number]>
  gameBuild: string
}

export interface ItemName {
  name: string
  category: string
  img: number
  /** From the catalogue or the game's text (not a guess from the class name). */
  known: boolean
}

export interface PlaceName {
  name: string
  /** "Pyro", "Stanton", ... when it can be told from the code. */
  system: string | null
  /** Planet or moon, e.g. "Bloom", when the code names one. */
  body: string | null
  known: boolean
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Splits CamelCase and underscores: "HurdynMining_HDMSOparei" → "Hurdyn Mining HDMS Oparei". */
export function humanize(code: string): string {
  return code
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

function categoryGuess(cls: string): string {
  if (/^harvestable_/i.test(cls)) return 'harvestable'
  if (/keycard|hackingchip|harddrive|compboard|serverblade|currency/i.test(cls)) return 'fps-utility'
  if (/_mag$/i.test(cls)) return 'fps-ammo'
  if (/^[a-z]{4}_(pistol|rifle|smg|lmg|shotgun|sniper)_/i.test(cls)) return 'fps-weapon'
  return 'other'
}

export function itemName(cls: string, t: NameTable): ItemName {
  const lc = cls.toLowerCase()
  const cat = t.items[lc]
  if (cat) return { name: cat[0], category: cat[1], img: cat[2], known: true }
  const text = t.itemText[lc]
  const category = categoryGuess(cls)
  if (text) return { name: text, category, img: t.categories[category]?.[1] ?? -1, known: true }
  // Carryables are often named under a shorter key ("..._physical_currency_scrip_merc_1") or
  // only as a commodity ("..._yormandi_tongue" → items_commodities_yormandi_tongue).
  const parts = lc.split('_')
  for (let i = 1; i < parts.length; i++) {
    const tail = parts.slice(i).join('_')
    const n = (tail.includes('_') ? t.itemText[tail] : undefined) ?? t.itemText[`commodity:${tail}`]
    if (n) return { name: n, category, img: t.categories[category]?.[1] ?? -1, known: true }
  }
  // ...or under a longer one with a manufacturer prefix ("sasu_carryable_1h_cy_medical_canister_healing_1").
  const prefixed = Object.keys(t.itemText).find((k) => k.endsWith(`_${lc}`))
  if (prefixed) return { name: t.itemText[prefixed], category, img: t.categories[category]?.[1] ?? -1, known: true }
  const tidy = cls.replace(/^(FPS_Consumable_|Carryable_\d?H_[A-Z]{2}_)/i, '')
  return { name: humanize(tidy), category, img: t.categories[category]?.[1] ?? -1, known: false }
}

const SYSTEMS = ['Stanton', 'Pyro', 'Nyx', 'Castra', 'Magnus', 'Terra']
const RR_SYSTEM: Record<string, string> = { HUR: 'Stanton', CRU: 'Stanton', ARC: 'Stanton', MIC: 'Stanton' }
const RR_BODY: Record<string, string> = { HUR: 'stanton1', CRU: 'stanton2', ARC: 'stanton3', MIC: 'stanton4' }

/** Codes whose names live under unrelated keys. */
const ALIASES: Record<string, string> = {
  rr_hur_leo: 'stanton1_transfer',
  rr_cru_leo: 'stanton2_transfer_seraphim',
  rr_arc_leo: 'stanton3_transfer',
  rr_mic_leo: 'stanton4_transfer',
  nyx_levski: 'delamar_levski',
  prisonmine_stanton1b: 'stanton1b_aberdeen_prison',
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI']

/** "Stanton4a_..." → body key "stanton4a"; "RR_P3_LEO" → "pyro3"; "Outpost_PAF_Stanton2b_..." → "stanton2b". */
function bodyKey(code: string): string | null {
  const rr = /^RR_(HUR|CRU|ARC|MIC|P(\d))_/i.exec(code)
  if (rr) return rr[2] ? `pyro${rr[2]}` : RR_BODY[rr[1].toUpperCase()]
  const m = /(?:^|_)((?:Stanton|Pyro|Nyx)\d[a-f]?)(?:_|$)/i.exec(code)
  return m ? m[1].toLowerCase() : null
}

function systemOf(code: string): string | null {
  const rr = /^RR_(HUR|CRU|ARC|MIC|P\d)/i.exec(code)
  if (rr) return RR_SYSTEM[rr[1].toUpperCase()] ?? 'Pyro'
  const jp = /^RR_JP_([A-Z][a-z]+)/.exec(code)
  if (jp) return jp[1]
  for (const s of SYSTEMS) if (new RegExp(`(^|_)${s}(\\d|_|$)`, 'i').test(code)) return s
  if (/^delamar|levski|grimhex/i.test(code)) return /grimhex/i.test(code) ? 'Stanton' : 'Nyx'
  return null
}

function ruleName(code: string, t: NameTable): string | null {
  const p = t.places
  const lc = code.toLowerCase()
  if (p[lc]) return p[lc]
  if (ALIASES[lc] && p[ALIASES[lc]]) return p[ALIASES[lc]]
  let m: RegExpExecArray | null
  // Pyro stations: RR_P3_LEO → RR_P3 ("Orbituary").
  if ((m = /^(rr_\w+?)_leo$/.exec(lc)) && p[m[1]]) return p[m[1]]
  // Jump point stations are named after where they lead: RR_JP_StantonPyro (in Stanton) → "Pyro Gateway".
  if ((m = /^RR_JP_[A-Z][a-z]+([A-Z][a-z]+)$/.exec(code))) return `${m[1]} Gateway`
  // Outpost_PAF_Stanton2b_Lamina_2 → "Lamina PAF-II"; Outpost_OLP_Stanton1b_Ruptura → "Ruptura OLP".
  if ((m = /^Outpost_PAF_\w+?_([A-Za-z]+)_(\d)$/.exec(code))) return `${m[1]} PAF-${ROMAN[Number(m[2])] ?? m[2]}`
  if ((m = /^Outpost_OLP_\w+?_([A-Za-z]+)$/.exec(code))) return `${m[1]} OLP`
  // Pyro1_ASD_Monorail_LazarusTransportHub_Phoenix_1A → Pyro1_ASD_Monorail_Compound_1A.
  if ((m = /^(pyro\d)_asd_monorail_\w+_(\d[a-c])$/.exec(lc)) && p[`${m[1]}_asd_monorail_compound_${m[2]}`])
    return p[`${m[1]}_asd_monorail_compound_${m[2]}`]
  if (/^AsteroidClusterBase_Pyro_Dungeon_Executive/i.test(code)) return 'PYAM Executive Hangars'
  if ((m = /^TheCollectorAsteroid_/i.exec(code))) return 'Wikelo Emporium'
  return null
}

/** Finds a place of the same planet whose name contains the code's last word ("HDMSOparei" → "HDMS-Oparei"). */
function fuzzyName(code: string, t: NameTable): string | null {
  const whole = norm(code)
  const last = norm(code.split('_').pop() ?? '')
  const body = bodyKey(code)
  let best: string | null = null
  for (const [k, v] of Object.entries(t.places)) {
    const nv = norm(v)
    if (nv === whole) return v
    if (last.length < 5 || /^\d+$/.test(last) || !body || !k.startsWith(`${body}_`)) continue
    if (nv.includes(last) && (!best || v.length < best.length)) best = v
  }
  return best
}

function tidy(code: string): string {
  const words = code.split('_').filter((w) => !/^(Stanton|Pyro|Nyx)\d?[a-f]?$/i.test(w) && !/^RR$/i.test(w))
  return humanize(words.join('_') || code)
}

export function placeName(code: string, t: NameTable): PlaceName {
  const body = bodyKey(code)
  const system = systemOf(code)
  const bodyName = body && t.places[body] ? t.places[body].trim() : null
  const name = ruleName(code, t) ?? fuzzyName(code, t)
  return { name: name?.trim() ?? tidy(code), system, body: bodyName, known: name != null }
}
