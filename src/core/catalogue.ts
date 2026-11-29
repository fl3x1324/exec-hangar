/**
 * Org-bank item catalogue: Star Citizen Wiki API data + game-file icons →
 * one list of bankable things (items and commodities) with a bank category
 * and the best available image.
 *
 * Pure logic only. Fetching, Data.p4k reading and file writing live in
 * scripts/catalogue.ts. Findings behind these choices: docs/catalogue-spike.md.
 */

/** Subset of a Star Citizen Wiki `/api/items` record that we use. */
export interface WikiItem {
  uuid: string
  class_name: string
  name: string
  classification?: string | null
  type?: string | null
  sub_type?: string | null
  size?: number | null
  grade?: string | number | null
  manufacturer?: { name?: string | null; code?: string | null } | null
  images?: WikiImage[] | null
  web_url?: string | null
}

/** Subset of a Star Citizen Wiki `/api/commodities` record that we use. */
export interface WikiCommodity {
  uuid: string
  key: string
  name: string
  commodity_groups?: string[] | null
  kind?: string | null
  images?: WikiImage[] | null
  web_url?: string | null
}

export interface WikiImage {
  original_url: string
  thumbnail_url?: string | null
}

export type CategoryId =
  | 'commodity'
  | 'fps-weapon'
  | 'fps-ammo'
  | 'fps-attachment'
  | 'armor'
  | 'clothing'
  | 'consumable'
  | 'fps-utility'
  | 'ship-weapon'
  | 'ordnance'
  | 'ship-component'
  | 'mining-salvage'
  | 'harvestable'
  | 'decoration'
  | 'other'

export interface Category {
  id: CategoryId
  label: string
  /** Game-file icon (basename in Data/UI/Textures/Vector/General/Items). */
  icon: string
}

/** Bank categories, in display order. Icons are the in-game inventory filter icons. */
export const CATEGORIES: Category[] = [
  { id: 'commodity', label: 'Commodities', icon: 'Inv_filter_Icons_commodities.svg' },
  { id: 'fps-weapon', label: 'FPS Weapons', icon: 'Inv_filter_Icons_weapons.svg' },
  { id: 'fps-ammo', label: 'FPS Ammo', icon: 'Inv_filter_Icons_ammo.svg' },
  { id: 'fps-attachment', label: 'Weapon Attachments', icon: 'Inv_filter_Icons_weapons.svg' },
  { id: 'armor', label: 'Armor', icon: 'Inv_filter_Icons_armor.svg' },
  { id: 'clothing', label: 'Clothing', icon: 'Inv_filter_Icons_clothing.svg' },
  { id: 'consumable', label: 'Food & Medical', icon: 'Inv_filter_Icons_sustenance.svg' },
  { id: 'fps-utility', label: 'Tools & Gadgets', icon: 'Inv_filter_Icons_utilities.svg' },
  { id: 'ship-weapon', label: 'Ship Weapons', icon: 'Inv_filter_Icons_vehicle_parts.svg' },
  { id: 'ordnance', label: 'Missiles & Bombs', icon: 'Inv_filter_Icons_vehicle_parts.svg' },
  { id: 'ship-component', label: 'Ship Components', icon: 'Inv_filter_Icons_vehicle_parts.svg' },
  { id: 'mining-salvage', label: 'Mining & Salvage', icon: 'inv_filter_icon_minerals.svg' },
  { id: 'harvestable', label: 'Harvestables & Trophies', icon: 'inv_filter_icon_organics.svg' },
  { id: 'decoration', label: 'Decorations', icon: 'Inv_filter_Icons_other.svg' },
  { id: 'other', label: 'Other', icon: 'Inv_filter_Icons_other.svg' },
]

const SHIP_COMPONENTS = new Set([
  'PowerPlant',
  'Cooler',
  'Shield',
  'QuantumDrive',
  'Radar',
  'JumpDrive',
  'LifeSupportGenerator',
  'QuantumInterdictionGenerator',
  'EMP',
])

/**
 * Wiki classification (e.g. `FPS.WeaponAttachment.Magazine`) → bank category,
 * or null for things a bank doesn't hold: ship-bound parts (turrets, thrusters,
 * fuel tanks, hull armor), account-bound paints, seats, beds, cargo boxes, etc.
 */
export function categorize(item: Pick<WikiItem, 'classification' | 'type' | 'sub_type'>): CategoryId | null {
  const c = item.classification ?? ''
  const [domain, group, sub] = c.split('.')
  if (domain === 'FPS') {
    switch (group) {
      case 'Weapon':
        return sub === 'Gadget' ? 'fps-utility' : 'fps-weapon'
      case 'WeaponAttachment':
        if (sub === 'Magazine' || sub === 'Missile') return 'fps-ammo'
        return sub === 'Utility' ? 'fps-utility' : 'fps-attachment'
      case 'Armor':
        return 'armor'
      case 'Clothing':
      case 'Accessory':
        return 'clothing'
      case 'Consumable':
        return sub === 'Hacking' ? 'fps-utility' : 'consumable'
      case 'MobiGlas':
      case 'Jetpack':
        return 'fps-utility'
    }
    return 'other'
  }
  if (domain === 'Ship') {
    if (group === 'Weapon' || group === 'MissileLauncher' || group === 'BombRack') return 'ship-weapon'
    if (group === 'Missile' || group === 'Bomb') return 'ordnance'
    if (SHIP_COMPONENTS.has(group)) return 'ship-component'
    if (group === 'Mining' || group === 'Salvage' || group === 'Beam') return 'mining-salvage'
    if (group === 'Flair') return 'decoration'
    return null
  }
  if (domain === 'Mining') return 'mining-salvage'
  if (!c && item.type === 'Misc') return item.sub_type === 'Harvestable' ? 'harvestable' : 'other'
  return null
}

/**
 * Generic props that are noise in a bank catalogue (world clutter with dozens
 * of look-alike variants). Matched on the exact display name, case-insensitive.
 * Real loot (plushies, coins, medals, minerals, drugs) is deliberately kept.
 */
export const NAME_BLOCKLIST = new Set(
  [
    'Book',
    'Bottle',
    'Comb',
    'Container',
    'Cryopod',
    'Datapad',
    'Hair Care Product',
    'Pepper',
    'Personal Care Product',
    'Plastic Cup',
    'Quantity',
    'Salt',
    'Shipment',
    'Soap',
    'Toothbrush',
    'Cup',
    'Mug',
    'Can',
    'Placeholder',
  ].map((n) => n.toLowerCase()),
)

export const isBlockedName = (name: string) => NAME_BLOCKLIST.has(name.trim().toLowerCase())

/** Commodity groups that are game-internal resources, not tradeable goods. */
const INTERNAL_COMMODITY_GROUPS = new Set(['HeatPlaceholder', 'PowerPlaceholder', 'LifeSupportPlaceholder', 'CleanAir'])

export function isBankableCommodity(c: Pick<WikiCommodity, 'commodity_groups'>): boolean {
  return !(c.commodity_groups ?? []).some((g) => INTERNAL_COMMODITY_GROUPS.has(g))
}

/** Commodity group → game sub-filter icon, used when a commodity has no icon of its own. */
const COMMODITY_GROUP_ICONS: Record<string, string> = {
  Metal: 'inv_filter_icon_metals.svg',
  Alloy: 'inv_filter_icon_metals.svg',
  UnrefinedOres: 'inv_filter_icon_metals.svg',
  Mineral: 'inv_filter_icon_minerals.svg',
  Raw_Minerals: 'inv_filter_icon_minerals.svg',
  Gas: 'inv_filter_icons_gas.svg',
  Halogen: 'inv_filter_icons_gas.svg',
  Organic: 'inv_filter_icon_organics.svg',
  Food: 'inv_filter_icon_organics.svg',
  SyntheticMaterials: 'inv_filter_icon_synthetics.svg',
  Nonmetal: 'inv_filter_icon_nonmetals.svg',
}

export function commodityGroupIcon(groups: string[] | null | undefined): string | null {
  for (const g of groups ?? []) if (COMMODITY_GROUP_ICONS[g]) return COMMODITY_GROUP_ICONS[g]
  return null
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '')
/** Spelling differences between wiki commodity keys and game icon names. */
const COMMODITY_ICON_ALIASES: Record<string, string> = {
  aluminum: 'aluminium',
  goldenmedmon: 'goldenmedmons',
}

/**
 * Wiki commodity key (e.g. `Gold`, `Ore_Gold`, `Aluminum`) → matching game icon
 * among `Inv_Icon_*.svg` basenames, or null. Raw/ore variants share the refined icon.
 */
export function matchCommodityIcon(key: string, iconFiles: readonly string[]): string | null {
  const byKey = new Map<string, string>()
  for (const f of iconFiles) {
    const m = /^Inv_Icon_(.+)\.svg$/i.exec(f)
    if (m) byKey.set(norm(m[1]), f)
  }
  let k = norm(key.replace(/^(Ore|Raw)_/i, '').replace(/_?(Raw|Ore|Unprocessed)$/i, ''))
  k = COMMODITY_ICON_ALIASES[k] ?? k
  return byKey.get(k) ?? byKey.get(`${k}s`) ?? (k.endsWith('s') ? byKey.get(k.slice(0, -1)) : undefined) ?? null
}

/**
 * MediaWiki thumbnail URL at `width` px (WebP). Works for both existing
 * `/thumb/…/600px-…` URLs and plain originals.
 */
export function wikiThumbUrl(img: WikiImage, width: number): string {
  const src = img.thumbnail_url || img.original_url
  const thumb = /^(https?:\/\/[^/]+)\/thumb\/(.+?)\/\d+px-([^/?]+?)(\?.*)?$/.exec(src)
  if (thumb) return `${thumb[1]}/thumb/${thumb[2]}/${width}px-${thumb[3]}${thumb[4] ?? ''}`
  const orig = /^(https?:\/\/[^/]+)\/(\w\/\w\w\/([^/?]+))(\?.*)?$/.exec(src)
  if (orig) {
    const ext = /\.webp$/i.test(orig[3]) ? '' : '.webp'
    return `${orig[1]}/thumb/${orig[2]}/${width}px-${orig[3]}${ext}${orig[4] ?? ''}`
  }
  return src
}

/**
 * Prefer images hosted on the wiki's media server (it can make thumbnails);
 * other hosts (e.g. cstone.space) only serve full-size originals.
 */
export function pickWikiImage(images: WikiImage[] | null | undefined): WikiImage | undefined {
  return images?.find((i) => /^https?:\/\/media\.starcitizen\.tools\//.test(i.original_url)) ?? images?.[0]
}

export type ImageSource = 'wiki' | 'game' | 'category'

export interface CatalogueEntry {
  /** Stable key: the game class name for items, `commodity:<key>` for commodities. */
  id: string
  kind: 'item' | 'commodity'
  name: string
  category: CategoryId
  /** Wiki classification or commodity groups, for finer filtering. */
  classification: string | null
  manufacturer: string | null
  size: number | null
  grade: string | null
  unit: 'scu' | 'pcs'
  image: { path: string; source: ImageSource }
  /** Remote image to fetch into `image.path` when source is 'wiki'. */
  imageUrl?: string
  wikiUrl: string | null
}

export interface Catalogue {
  generatedAt: string
  /** Game build the icons came from, e.g. 4.10.201.48085 (13220821). */
  gameBuild: string | null
  /** Game version the wiki data describes, e.g. 4.10.3-LIVE.13165946. */
  wikiVersion: string | null
  categories: (Category & { iconPath: string; count: number })[]
  items: CatalogueEntry[]
}

export const ICON_DIR = 'icons'
export const IMAGE_DIR = 'img'

const safeFile = (id: string) => id.replace(/[^A-Za-z0-9_.-]/g, '_')

export interface BuildInput {
  items: WikiItem[]
  commodities: WikiCommodity[]
  /** Basenames of the game icons that were extracted into ICON_DIR. */
  gameIcons: readonly string[]
  gameBuild: string | null
  wikiVersion: string | null
  thumbWidth: number
  now: Date
}

export function buildCatalogue(input: BuildInput): Catalogue {
  const categoryIcon = (id: CategoryId) => `${ICON_DIR}/${CATEGORIES.find((c) => c.id === id)!.icon}`
  const entries: CatalogueEntry[] = []
  const seen = new Set<string>()

  for (const it of input.items) {
    const category = categorize(it)
    if (!category || !it.class_name || !it.name?.trim() || isBlockedName(it.name) || seen.has(it.class_name)) continue
    seen.add(it.class_name)
    const img = pickWikiImage(it.images)
    entries.push({
      id: it.class_name,
      kind: 'item',
      name: it.name,
      category,
      classification: it.classification ?? it.type ?? null,
      manufacturer: it.manufacturer?.name || null,
      size: it.size ?? null,
      grade: it.grade == null ? null : String(it.grade),
      unit: 'pcs',
      image: img
        ? { path: `${IMAGE_DIR}/${safeFile(it.class_name)}.webp`, source: 'wiki' }
        : { path: categoryIcon(category), source: 'category' },
      imageUrl: img ? wikiThumbUrl(img, input.thumbWidth) : undefined,
      wikiUrl: it.web_url ?? null,
    })
  }

  for (const c of input.commodities) {
    if (!isBankableCommodity(c) || !c.key || !c.name?.trim()) continue
    const id = `commodity:${c.key}`
    if (seen.has(id)) continue
    seen.add(id)
    const gameIcon = matchCommodityIcon(c.key, input.gameIcons)
    const groupIcon = commodityGroupIcon(c.commodity_groups)
    const img = pickWikiImage(c.images)
    let image: CatalogueEntry['image']
    let imageUrl: string | undefined
    if (gameIcon) image = { path: `${ICON_DIR}/${gameIcon}`, source: 'game' }
    else if (img) {
      image = { path: `${IMAGE_DIR}/${safeFile(id)}.webp`, source: 'wiki' }
      imageUrl = wikiThumbUrl(img, input.thumbWidth)
    } else if (groupIcon && input.gameIcons.includes(groupIcon)) image = { path: `${ICON_DIR}/${groupIcon}`, source: 'category' }
    else image = { path: categoryIcon('commodity'), source: 'category' }
    entries.push({
      id,
      kind: 'commodity',
      name: c.name,
      category: 'commodity',
      classification: (c.commodity_groups ?? []).join(', ') || null,
      manufacturer: null,
      size: null,
      grade: null,
      unit: 'scu',
      image,
      imageUrl,
      wikiUrl: c.web_url ?? null,
    })
  }

  const order = new Map(CATEGORIES.map((c, i) => [c.id, i]))
  entries.sort((a, b) => order.get(a.category)! - order.get(b.category)! || a.name.localeCompare(b.name))

  return {
    generatedAt: input.now.toISOString(),
    gameBuild: input.gameBuild,
    wikiVersion: input.wikiVersion,
    categories: CATEGORIES.map((c) => ({
      ...c,
      iconPath: `${ICON_DIR}/${c.icon}`,
      count: entries.filter((e) => e.category === c.id).length,
    })),
    items: entries,
  }
}

/**
 * Search helper for the bank UI: every whitespace-separated term must match
 * the name, class name, manufacturer or classification (case-insensitive).
 */
export function matchesQuery(e: CatalogueEntry, query: string): boolean {
  const hay = `${e.name} ${e.id} ${e.manufacturer ?? ''} ${e.classification ?? ''}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => hay.includes(t))
}
