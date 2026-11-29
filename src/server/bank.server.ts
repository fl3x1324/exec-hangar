import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { deleteCookie, getCookie, getRequestProtocol, setCookie } from '@tanstack/react-start/server'
import { BankStore } from './bankStore'
import { dataDir } from './store.server'
import { verifyTokenRecord } from './tokens.server'

/** The org bank ledger at <DATA_DIR>/bank.sqlite (opened on first use). */
let store: BankStore | null = null
export function bank(): BankStore {
  if (!store) {
    mkdirSync(dataDir(), { recursive: true })
    store = new BankStore(join(dataDir(), 'bank.sqlite'))
  }
  return store
}

/**
 * Banker sessions: the banker pastes their banker token once; it is kept in an
 * HttpOnly, SameSite=Strict cookie and checked against the token store on
 * every request, so revoking the token in /admin signs them out immediately.
 */
const COOKIE = 'eh_banker'
const SESSION_S = 30 * 24 * 3600

export type Banker = { id: string; name: string }

export async function currentBanker(): Promise<Banker | null> {
  const raw = getCookie(COOKIE)
  return raw ? verifyTokenRecord(raw, 'banker') : null
}

export async function requireBanker(): Promise<Banker> {
  const b = await currentBanker()
  if (!b) throw new Error('Sign in as a banker first.')
  return b
}

export async function startBankerSession(token: string): Promise<Banker | null> {
  const b = await verifyTokenRecord(token.trim(), 'banker')
  if (!b) return null
  setCookie(COOKIE, token.trim(), {
    httpOnly: true,
    sameSite: 'strict',
    secure: getRequestProtocol() === 'https',
    path: '/',
    maxAge: SESSION_S,
  })
  return b
}

export function endBankerSession() {
  deleteCookie(COOKIE, { path: '/' })
}
