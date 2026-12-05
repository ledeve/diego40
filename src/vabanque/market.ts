import { HOUR, MIN } from './sim'
import type { Candle, FundingEvent } from './sim'

const FAPI = 'https://fapi.binance.com/fapi/v1'
const COINGECKO = 'https://api.coingecko.com/api/v3'
const PAGE = 1500 // Binance kline page limit

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status} (${new URL(url).host})`)
  return (await res.json()) as T
}

type RawKline = [number, string, string, string, string, ...unknown[]]

async function markKlines(symbol: string, interval: '1m' | '1h', startTime: number, endTime?: number): Promise<Candle[]> {
  const q = new URLSearchParams({ symbol, interval, startTime: String(startTime), limit: String(PAGE) })
  if (endTime != null) q.set('endTime', String(endTime))
  const rows = await getJson<RawKline[]>(`${FAPI}/markPriceKlines?${q}`)
  const len = interval === '1m' ? MIN : HOUR
  return rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], len }))
}

/**
 * Mark-price history from `from` to now. With `minuteDetail`, the first ~25 h
 * come as 1m candles (one request), the rest as 1h candles.
 */
export async function fetchMarkHistory(symbol: string, from: number, now: number, minuteDetail: boolean): Promise<Candle[]> {
  let out: Candle[] = []
  let cursor: number
  if (minuteDetail) {
    const start = Math.floor(from / MIN) * MIN
    const minuteEnd = Math.floor((start + PAGE * MIN) / HOUR) * HOUR
    out = await markKlines(symbol, '1m', start, Math.min(minuteEnd, now) - 1)
    cursor = minuteEnd
  } else {
    cursor = Math.floor(from / HOUR) * HOUR
  }
  while (cursor <= now) {
    const page = await markKlines(symbol, '1h', cursor)
    out = out.concat(page)
    if (page.length < PAGE) break
    cursor = page[page.length - 1].t + HOUR
  }
  return out
}

/**
 * Last-price close of the 1m candle holding `t`: the fill of a market order then.
 * A minute without trades yet (e.g. "now") falls back to the latest earlier candle.
 */
export async function fetchCloseAt(symbol: string, t: number): Promise<number> {
  const minute = Math.floor(t / MIN) * MIN
  const rows = await getJson<RawKline[]>(`${FAPI}/klines?symbol=${symbol}&interval=1m&endTime=${minute + MIN - 1}&limit=1`)
  if (!rows.length || minute - rows[0][0] > HOUR) throw new Error(`Brak notowań ${symbol} w wybranym momencie`)
  return +rows[0][4]
}

interface RawFunding {
  fundingTime: number
  fundingRate: string
  markPrice?: string
}

export async function fetchFunding(symbol: string, from: number): Promise<FundingEvent[]> {
  let out: FundingEvent[] = []
  let cursor = from
  for (;;) {
    const rows = await getJson<RawFunding[]>(`${FAPI}/fundingRate?symbol=${symbol}&startTime=${cursor}&limit=1000`)
    out = out.concat(rows.map((r) => ({ t: r.fundingTime, rate: +r.fundingRate, mark: r.markPrice ? +r.markPrice : NaN })))
    if (rows.length < 1000) break
    cursor = rows[rows.length - 1].fundingTime + 1
  }
  return out
}

/** Live mark prices, keyed by Binance symbol. */
export async function fetchMarks(symbols: string[]): Promise<Record<string, number>> {
  const rows = await Promise.all(
    symbols.map((s) => getJson<{ symbol: string; markPrice: string }>(`${FAPI}/premiumIndex?symbol=${s}`)),
  )
  return Object.fromEntries(rows.map((r) => [r.symbol, +r.markPrice]))
}

/** Live USD prices, keyed by CoinGecko id. No stale fallback on purpose. */
export async function fetchCoinGecko(ids: string[]): Promise<Record<string, number>> {
  const data = await getJson<Record<string, { usd?: number }>>(
    `${COINGECKO}/simple/price?ids=${ids.join(',')}&vs_currencies=usd`,
  )
  const out: Record<string, number> = {}
  for (const [id, v] of Object.entries(data)) if (typeof v?.usd === 'number') out[id] = v.usd
  return out
}
