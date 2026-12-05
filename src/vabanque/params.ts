import { DEFAULT_LEVERAGE, DEFAULT_START, MAX_LEVERAGE, MIN_START } from './config'

// Page parameters, kept in the URL so a scenario can be shared:
//   /vabanque/?start=2026-12-05T10:00:00&lev=10   (start in Polish time)

export interface Params {
  start: number
  leverage: number
}

const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function warsawFields(t: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of parts.formatToParts(t)) if (p.type !== 'literal') out[p.type] = Number(p.value)
  return out
}

/** Warsaw offset from UTC at instant t, in ms. */
export function offsetAt(t: number): number {
  const f = warsawFields(t)
  return Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second) - Math.floor(t / 1000) * 1000
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "2026-12-04T23:16:55" (Polish time, seconds optional) → epoch ms. */
export function fromWarsawLocal(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim())
  if (!m) return null
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0)
  let t = asUtc - offsetAt(asUtc)
  t = asUtc - offsetAt(t) // second pass settles DST edges
  return Number.isFinite(t) ? t : null
}

export function toWarsawLocal(t: number): string {
  const f = warsawFields(t)
  return `${f.year}-${pad(f.month)}-${pad(f.day)}T${pad(f.hour)}:${pad(f.minute)}:${pad(f.second)}`
}

export function clampLeverage(v: number): number {
  return Math.min(MAX_LEVERAGE, Math.max(1, Math.round(v)))
}

export function readParams(search: string): Params {
  const q = new URLSearchParams(search)
  const raw = q.get('start')
  const parsed = raw ? fromWarsawLocal(raw) : null
  const start = parsed != null && parsed >= MIN_START && parsed <= Date.now() ? parsed : DEFAULT_START
  const lev = Number(q.get('lev'))
  return { start, leverage: q.has('lev') && Number.isFinite(lev) ? clampLeverage(lev) : DEFAULT_LEVERAGE }
}

export function writeParams(p: Params): string {
  const q: string[] = []
  if (p.start !== DEFAULT_START) q.push(`start=${toWarsawLocal(p.start)}`)
  if (p.leverage !== DEFAULT_LEVERAGE) q.push(`lev=${p.leverage}`)
  return q.length ? `?${q.join('&')}` : ''
}
