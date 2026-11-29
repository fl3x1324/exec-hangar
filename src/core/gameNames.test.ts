import { describe, expect, test } from 'bun:test'
import { humanize, itemName, placeName, type NameTable } from './gameNames'

// Entries copied from the 4.x global.ini and the bank catalogue.
const t: NameTable = {
  gameBuild: 'test',
  items: { volt_smg_energy_01_tint02: ['Quartz "Black Op" Energy SMG', 'fps-weapon', 7] },
  itemText: {
    'sasu_carryable_1h_cy_medical_canister_healing_1': 'C-71 Medical Case',
    'physical_currency_scrip_merc_1': 'MG Scrip',
    'commodity:yormandi_tongue': 'Yormandi Tongue',
  },
  places: {
    pyro3: 'Bloom',
    rr_p3: 'Orbituary',
    stanton1: 'Hurston',
    stanton1_transfer: 'Everus Harbor',
    stanton2_orison: 'Orison',
    rr_cru_l1: 'CRU-L1 Ambitious Dream Station',
    stanton1_hurdynmining_002: 'HDMS-Oparei',
    stanton4: 'microTech',
    stanton4_distributioncenter_microtech_02: 'microTech Logistics Depot S4LD13',
    stanton2b_outpost_col_m_drlct_paf_1_2: 'Lamina PAF-II',
    pyro1_asd_monorail_compound_1a: 'Lazarus Transport Hub Phoenix-I',
    delamar_levski: 'Levski',
    mission_location_stanton_0061: 'Grim HEX',
    stanton1a: 'Arial',
  },
  categories: { other: ['Other', 1], 'fps-utility': ['Utility', 2], harvestable: ['Harvestables', 3] },
}

describe('itemName', () => {
  test('catalogue first, then the game text, then a tidied class name', () => {
    expect(itemName('volt_smg_energy_01_tint02', t)).toEqual({ name: 'Quartz "Black Op" Energy SMG', category: 'fps-weapon', img: 7, known: true })
    expect(itemName('Carryable_1H_CY_medical_canister_healing_1', t)).toMatchObject({ name: 'C-71 Medical Case', known: true })
    expect(itemName('Carryable_1H_CY_Physical_Currency_Scrip_Merc_1', t)).toMatchObject({ name: 'MG Scrip', category: 'fps-utility' })
    expect(itemName('Carryable_2H_CY_yormandi_tongue', t)).toMatchObject({ name: 'Yormandi Tongue', known: true })
    expect(itemName('FPS_Consumable_KeyCard_Yormandi', t)).toEqual({ name: 'Key Card Yormandi', category: 'fps-utility', img: 2, known: false })
  })
})

describe('placeName', () => {
  test.each([
    ['RR_P3_LEO', 'Orbituary', 'Pyro', 'Bloom'],
    ['RR_HUR_LEO', 'Everus Harbor', 'Stanton', 'Hurston'],
    ['RR_CRU_L1', 'CRU-L1 Ambitious Dream Station', 'Stanton', null],
    ['Stanton2_Orison', 'Orison', 'Stanton', null],
    ['Stanton1_HurdynMining_HDMSOparei', 'HDMS-Oparei', 'Stanton', 'Hurston'],
    ['Stanton4_DistributionCentre_microTech_S4LD13', 'microTech Logistics Depot S4LD13', 'Stanton', 'microTech'],
    ['RR_JP_StantonPyro', 'Pyro Gateway', 'Stanton', null],
    ['Outpost_PAF_Stanton2b_Lamina_2', 'Lamina PAF-II', 'Stanton', null],
    ['Pyro1_ASD_Monorail_LazarusTransportHub_Phoenix_1A', 'Lazarus Transport Hub Phoenix-I', 'Pyro', null],
    ['Nyx_Levski', 'Levski', 'Nyx', null],
    ['GrimHEX', 'Grim HEX', 'Stanton', null],
  ])('%s → %s', (code, name, system, body) => {
    expect(placeName(code, t)).toMatchObject({ name, system, body, known: true })
  })

  test('unknown codes are tidied, keeping the planet as context', () => {
    expect(placeName('Stanton1a_ASD_Delve_Facility_007', t)).toEqual({ name: 'ASD Delve Facility 007', system: 'Stanton', body: 'Arial', known: false })
  })

  test('humanize', () => {
    expect(humanize('AsteroidClusterBase_Nyx_Social_Keeger_004')).toBe('Asteroid Cluster Base Nyx Social Keeger 004')
  })
})
