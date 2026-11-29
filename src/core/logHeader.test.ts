import { describe, expect, test } from 'bun:test'
import { compareVersions, latestRelease, matchesPatch, parseLogHeader } from './logHeader'

// Header lines as in real 4.x Game.log files.
const head = (branch: string, cl = '13220821') =>
  `<2026-11-29T18:06:57.342Z> FileVersion: 4.10.201.48085\n<2026-11-29T18:06:58.026Z> Branch: ${branch}\n<2026-11-29T18:06:58.026Z> Changelist: ${cl}\n`

describe('parseLogHeader', () => {
  test('patch and release come from the branch', () => {
    expect(parseLogHeader(head('sc-alpha-4.10.2'))).toEqual({ patch: '4.10.2', release: '4.10', changelist: 13220821 })
    expect(parseLogHeader(head('sc-alpha-4.10.0-hotfix'))).toMatchObject({ patch: '4.10.0', release: '4.10' })
    expect(parseLogHeader(head('sc-alpha-4.9'))).toMatchObject({ patch: '4.9.0', release: '4.9' })
  })
  test('no header: changelist from the backup file name, patch unknown', () => {
    expect(parseLogHeader('', 'Game Build(12568521) 06 Sep 26 (04 02 30).log')).toEqual({ patch: null, release: null, changelist: 12568521 })
  })
})

describe('patch selection', () => {
  const b410 = parseLogHeader(head('sc-alpha-4.10.2'))
  const b49 = parseLogHeader(head('sc-alpha-4.9.1'))
  test('versions compare numerically', () => {
    expect(compareVersions('4.9', '4.10')).toBeLessThan(0)
    expect(compareVersions('4.10.0', '4.10')).toBe(0)
  })
  test('a release matches all its patches; a patch only itself', () => {
    expect(matchesPatch(b410, '4.10')).toBe(true)
    expect(matchesPatch(b410, '4.10.2')).toBe(true)
    expect(matchesPatch(b410, '4.10.0')).toBe(false)
    expect(matchesPatch(b410, '4.1')).toBe(false)
    expect(matchesPatch(b49, '4.10')).toBe(false)
    expect(matchesPatch(parseLogHeader(''), '4.10')).toBe(false)
  })
  test('latest release', () => {
    expect(latestRelease([b49, b410, parseLogHeader('')])).toBe('4.10')
    expect(latestRelease([parseLogHeader('')])).toBeNull()
  })
})
