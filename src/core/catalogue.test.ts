import { describe, expect, test } from 'bun:test'
import {
  buildCatalogue,
  categorize,
  matchCommodityIcon,
  matchesQuery,
  pickWikiImage,
  wikiThumbUrl,
  type WikiCommodity,
  type WikiItem,
} from './catalogue'

const ICONS = [
  'Inv_Icon_Gold.svg',
  'Inv_Icon_Aluminium.svg',
  'Inv_Icon_GoldenMedmons.svg',
  'Inv_Icon_Quartz.svg',
  'Inv_filter_Icons_commodities.svg',
  'inv_filter_icon_metals.svg',
]

describe('categorize', () => {
  const cat = (classification: string | null, type?: string, sub_type?: string) =>
    categorize({ classification, type, sub_type })
  test('FPS', () => {
    expect(cat('FPS.Weapon.Medium')).toBe('fps-weapon')
    expect(cat('FPS.Weapon.Gadget')).toBe('fps-utility')
    expect(cat('FPS.WeaponAttachment.Magazine')).toBe('fps-ammo')
    expect(cat('FPS.WeaponAttachment.IronSight')).toBe('fps-attachment')
    expect(cat('FPS.WeaponAttachment.Utility')).toBe('fps-utility')
    expect(cat('FPS.Armor.Undersuit')).toBe('armor')
    expect(cat('FPS.Clothing.Hat')).toBe('clothing')
    expect(cat('FPS.Consumable.Medical')).toBe('consumable')
    expect(cat('FPS.Consumable.Hacking')).toBe('fps-utility')
  })
  test('ship', () => {
    expect(cat('Ship.Weapon.Gun')).toBe('ship-weapon')
    expect(cat('Ship.Missile.Torpedo')).toBe('ordnance')
    expect(cat('Ship.PowerPlant.Power')).toBe('ship-component')
    expect(cat('Ship.QuantumDrive')).toBe('ship-component')
    expect(cat('Ship.Mining.Gun')).toBe('mining-salvage')
    expect(cat('Ship.Flair.Flair_Wall')).toBe('decoration')
  })
  test('excluded: ship-bound, account-bound and furniture', () => {
    expect(cat('Ship.Paints')).toBeNull()
    expect(cat('Ship.Turret.BallTurret')).toBeNull()
    expect(cat('Ship.FuelTank')).toBeNull()
    expect(cat(null, 'Seat')).toBeNull()
    expect(cat(null, 'Cargo', 'Cargo')).toBeNull()
  })
  test('unclassified misc', () => {
    expect(cat(null, 'Misc', 'Harvestable')).toBe('harvestable')
    expect(cat(null, 'Misc', 'UNDEFINED')).toBe('other')
  })
})

describe('matchCommodityIcon', () => {
  test('exact, ore/raw variants, spelling aliases, plurals', () => {
    expect(matchCommodityIcon('Gold', ICONS)).toBe('Inv_Icon_Gold.svg')
    expect(matchCommodityIcon('Ore_Gold', ICONS)).toBe('Inv_Icon_Gold.svg')
    expect(matchCommodityIcon('Quartz_Raw', ICONS)).toBe('Inv_Icon_Quartz.svg')
    expect(matchCommodityIcon('Aluminum', ICONS)).toBe('Inv_Icon_Aluminium.svg')
    expect(matchCommodityIcon('GoldenMedmon', ICONS)).toBe('Inv_Icon_GoldenMedmons.svg')
    expect(matchCommodityIcon('Silnex', ICONS)).toBeNull()
  })
})

describe('wikiThumbUrl', () => {
  test('resizes an existing thumbnail, keeping the cache-buster', () => {
    expect(
      wikiThumbUrl(
        {
          original_url: 'https://media.starcitizen.tools/e/eb/Quartz_Batt.png?nldsg',
          thumbnail_url: 'https://media.starcitizen.tools/thumb/e/eb/Quartz_Batt.png/600px-Quartz_Batt.png.webp?nldsg',
        },
        256,
      ),
    ).toBe('https://media.starcitizen.tools/thumb/e/eb/Quartz_Batt.png/256px-Quartz_Batt.png.webp?nldsg')
  })
  test('builds a thumbnail from an original', () => {
    expect(wikiThumbUrl({ original_url: 'https://media.starcitizen.tools/c/cb/Cruz_-_Lux_Lable_Cutout.png?pkwgd' }, 256)).toBe(
      'https://media.starcitizen.tools/thumb/c/cb/Cruz_-_Lux_Lable_Cutout.png/256px-Cruz_-_Lux_Lable_Cutout.png.webp?pkwgd',
    )
  })
})

describe('pickWikiImage', () => {
  test('prefers wiki-hosted images over full-size external ones', () => {
    const ext = { original_url: 'https://cstone.space/uifimages/x.png' }
    const wiki = { original_url: 'https://media.starcitizen.tools/a/ab/X.png' }
    expect(pickWikiImage([ext, wiki])).toBe(wiki)
    expect(pickWikiImage([ext])).toBe(ext)
    expect(pickWikiImage([])).toBeUndefined()
  })
})

describe('buildCatalogue', () => {
  const img = { original_url: 'https://media.starcitizen.tools/1/12/P6.png', thumbnail_url: null }
  const items: WikiItem[] = [
    { uuid: '1', class_name: 'behr_sniper_ballistic_01_mag', name: 'P6-LR Magazine (8 cap)', classification: 'FPS.WeaponAttachment.Magazine', images: [img] },
    { uuid: '2', class_name: 'klwe_optics_tsco_3_5x_s2', name: 'TS-35 Basara', classification: 'FPS.WeaponAttachment.IronSight', images: [] },
    { uuid: '3', class_name: 'Paint_100i_Red', name: 'Red Paint', classification: 'Ship.Paints', images: [img] },
    { uuid: '4', class_name: 'behr_sniper_ballistic_01_mag', name: 'Duplicate', classification: 'FPS.WeaponAttachment.Magazine' },
    { uuid: '5', class_name: 'un_literature_book_3_b', name: 'Book', type: 'Misc', sub_type: 'UNDEFINED' },
  ]
  const commodities: WikiCommodity[] = [
    { uuid: 'a', key: 'Gold', name: 'Gold', commodity_groups: ['Metal'], images: [img] },
    { uuid: 'b', key: 'Ore_Jaclium', name: 'Jaclium (Ore)', commodity_groups: ['UnrefinedOres'] },
    { uuid: 'c', key: 'Silnex', name: 'Silnex', commodity_groups: ['ProcessedGoods'] },
    { uuid: 'd', key: 'Heat', name: 'Heat', commodity_groups: ['HeatPlaceholder'] },
    { uuid: 'e', key: 'Unnamed', name: '', commodity_groups: ['Organic'] },
  ]
  const cat = buildCatalogue({
    items,
    commodities,
    gameIcons: ICONS,
    gameBuild: '4.10.201.48085 (13220821)',
    wikiVersion: '4.10.3-LIVE.13165946',
    thumbWidth: 256,
    now: new Date('2026-11-29T00:00:00Z'),
  })
  const byId = Object.fromEntries(cat.items.map((e) => [e.id, e]))

  test('keeps bankable things once, drops the rest', () => {
    expect(cat.items.map((e) => e.id).sort()).toEqual(
      ['behr_sniper_ballistic_01_mag', 'commodity:Gold', 'commodity:Ore_Jaclium', 'commodity:Silnex', 'klwe_optics_tsco_3_5x_s2'].sort(),
    )
  })
  test('image priority', () => {
    expect(byId['behr_sniper_ballistic_01_mag'].image).toEqual({ path: 'img/behr_sniper_ballistic_01_mag.webp', source: 'wiki' })
    expect(byId['behr_sniper_ballistic_01_mag'].imageUrl).toContain('/256px-P6.png.webp')
    expect(byId['klwe_optics_tsco_3_5x_s2'].image).toEqual({ path: 'icons/Inv_filter_Icons_weapons.svg', source: 'category' })
    // Game icon beats the wiki image for commodities (consistent in-game style).
    expect(byId['commodity:Gold'].image).toEqual({ path: 'icons/Inv_Icon_Gold.svg', source: 'game' })
    expect(byId['commodity:Ore_Jaclium'].image).toEqual({ path: 'icons/inv_filter_icon_metals.svg', source: 'category' })
    expect(byId['commodity:Silnex'].image).toEqual({ path: 'icons/Inv_filter_Icons_commodities.svg', source: 'category' })
  })
  test('units, order and category counts', () => {
    expect(byId['commodity:Gold'].unit).toBe('scu')
    expect(byId['behr_sniper_ballistic_01_mag'].unit).toBe('pcs')
    expect(cat.items[0].category).toBe('commodity')
    expect(cat.categories.find((c) => c.id === 'commodity')!.count).toBe(3)
    expect(cat.categories.find((c) => c.id === 'fps-ammo')!.count).toBe(1)
  })
  test('search', () => {
    expect(matchesQuery(byId['behr_sniper_ballistic_01_mag'], 'p6 mag')).toBe(true)
    expect(matchesQuery(byId['behr_sniper_ballistic_01_mag'], 'behr_sniper')).toBe(true)
    expect(matchesQuery(byId['behr_sniper_ballistic_01_mag'], 'quartz')).toBe(false)
  })
})
