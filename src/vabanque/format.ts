// Polish formatting: decimal comma, Warsaw time, a real minus sign.

const TZ = 'Europe/Warsaw'
const MINUS = '−'
const cache = new Map<string, Intl.NumberFormat>()

function nf(min: number, max = min): Intl.NumberFormat {
  const key = `${min}:${max}`
  let f = cache.get(key)
  if (!f) {
    f = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: min, maximumFractionDigits: max })
    cache.set(key, f)
  }
  return f
}

const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v)

/** Sign of v as shown with d decimals: nothing when it rounds to zero. */
function sign(v: number, d: number, plus: boolean): string {
  if (Math.round(Math.abs(v) * 10 ** d) === 0) return ''
  return v < 0 ? MINUS : plus ? '+' : ''
}

export function num(v: number | null | undefined, d = 2): string {
  if (!ok(v)) return '—'
  return sign(v, d, false) + nf(d).format(Math.abs(v))
}

/** Price with decimals that suit its size ($60,83 / $0,7690 / $0,004088). */
export function price(v: number | null | undefined): string {
  if (!ok(v)) return '—'
  const a = Math.abs(v)
  const d = a >= 1 ? 2 : a >= 0.01 ? 4 : 6
  return sign(v, d, false) + '$' + nf(d).format(a)
}

export function usd(v: number | null | undefined, d = 2): string {
  if (!ok(v)) return '—'
  return sign(v, d, false) + '$' + nf(d).format(Math.abs(v))
}

export function signedUsd(v: number | null | undefined, d = 2): string {
  if (!ok(v)) return '—'
  return sign(v, d, true) + '$' + nf(d).format(Math.abs(v))
}

/** Axis labels: up to two decimals, none when not needed. */
export function usdShort(v: number): string {
  return sign(v, 2, false) + '$' + nf(0, 2).format(Math.abs(v))
}

export function usdc(v: number | null | undefined, d = 2, signed = false): string {
  if (!ok(v)) return '—'
  return sign(v, d, signed) + nf(d).format(Math.abs(v)) + ' USDC'
}

/** Ratio as percent: 0.0508 -> "+5,08%". */
export function pct(v: number | null | undefined, d = 2, signed = true): string {
  if (!ok(v)) return '—'
  return sign(v * 100, d, signed) + nf(d).format(Math.abs(v * 100)) + '%'
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pl-PL', { timeZone: TZ, ...o })
const fDateTime = fmt({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const fDateTimeSec = fmt({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const fShort = fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const fShortSec = fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const fDate = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' })
const fDayMonth = fmt({ day: '2-digit', month: '2-digit' })
const fHm = fmt({ hour: '2-digit', minute: '2-digit' })
const fHms = fmt({ hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** A moment known to candle precision: "04.12, 23:46" or "05.12, 00:00–01:00". */
export function when(t: number, len: number): string {
  return len <= 60_000 ? fShort.format(t) : `${fShort.format(t)}–${fHm.format(t + len)}`
}

export const dateTime = (t: number) => fDateTime.format(t)
export const dateTimeSec = (t: number) => fDateTimeSec.format(t)
export const shortDateTime = (t: number) => fShort.format(t)
/** "04.12, 23:16:55"; seconds only when they are not :00. */
export const shortDateTimeSec = (t: number) => (Math.floor(t / 1000) % 60 ? fShortSec : fShort).format(t)
export const date = (t: number) => fDate.format(t)
export const hm = (t: number) => fHm.format(t)
export const clock = (t: number) => fHms.format(t)

/** Chart tick: day.month for daily steps and at midnight, otherwise the time. */
export function chartTick(t: number, step: number): string {
  const time = fHm.format(t)
  return step >= 86_400_000 || time === '00:00' ? fDayMonth.format(t) : time
}

/** Polish plural: plural(5, 'rozliczenie', 'rozliczenia', 'rozliczeń') -> "5 rozliczeń". */
export function plural(n: number, one: string, few: string, many: string): string {
  const word =
    n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many
  return `${n} ${word}`
}

export function days(n: number): string {
  return `${n} ${n === 1 ? 'dzień' : 'dni'}`
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(s / 86_400)
  const h = Math.floor((s % 86_400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${days(d)} ${h} h`
  if (h > 0) return `${h} h ${m} min`
  if (m >= 10) return `${m} min`
  if (m > 0) return `${m} min ${s % 60} s`
  return `${s} s`
}
