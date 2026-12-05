// Pure simulation of the "Va Banque" paper trade: an isolated-margin perp long
// liquidated on mark price, and a USDC loan against memecoin collateral.

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
export const YEAR = 365 * DAY

/** Mark-price candle; `len` is the candle length in ms (1m or 1h). */
export interface Candle {
  t: number
  o: number
  h: number
  l: number
  c: number
  len: number
}

export interface FundingEvent {
  t: number
  rate: number
  /** Mark price at funding time (NaN when the API omits it). */
  mark: number
}

export interface PerpParams {
  entryTime: number
  entryPrice: number
  margin: number
  leverage: number
  /** Maintenance margin rate. */
  mmr: number
}

/** `len` is how precise `t` is: 0 = exact, otherwise the candle length. */
export interface Liquidation {
  t: number
  price: number
  len: number
}

export interface PerpState {
  size: number
  notional: number
  /** Isolated margin after funding (frozen at liquidation). */
  margin: number
  /** Positive = paid by the long, negative = received. */
  fundingPaid: number
  fundingCount: number
  liqPrice: number
  liquidation: Liquidation | null
}

/** Isolated long: liquidated when margin + PnL <= mmr * size * price. */
export function liqPriceFor(p: PerpParams, size: number, margin: number): number {
  return (p.entryPrice - margin / size) / (1 - p.mmr)
}

export function simulatePerp(p: PerpParams, candles: Candle[], funding: FundingEvent[]): PerpState {
  const size = (p.margin * p.leverage) / p.entryPrice
  const notional = p.margin * p.leverage
  // The entry minute's candle also holds prices from before the entry, so skip it.
  const entryMinute = Math.floor(p.entryTime / MIN) * MIN

  type Ev = { t: number; order: number; f?: FundingEvent; c?: Candle }
  const events: Ev[] = [
    ...funding
      .filter((f) => f.t > p.entryTime)
      .map((f) => ({ t: Math.floor(f.t / MIN) * MIN, order: 0, f })),
    ...candles.filter((c) => c.t > entryMinute).map((c) => ({ t: c.t, order: 1, c })),
  ].sort((a, b) => a.t - b.t || a.order - b.order)

  let margin = p.margin
  let fundingPaid = 0
  let fundingCount = 0
  let lastClose = p.entryPrice
  let liq = liqPriceFor(p, size, margin)
  const state = (liquidation: Liquidation | null): PerpState => ({
    size,
    notional,
    margin,
    fundingPaid,
    fundingCount,
    liqPrice: liq,
    liquidation,
  })

  for (const e of events) {
    if (e.f) {
      const mark = Number.isFinite(e.f.mark) ? e.f.mark : lastClose
      const pay = size * mark * e.f.rate // a long pays when the rate is positive
      margin -= pay
      fundingPaid += pay
      fundingCount += 1
      liq = liqPriceFor(p, size, margin)
      if (mark <= liq) return state({ t: e.f.t, price: mark, len: 0 })
    } else if (e.c) {
      if (e.c.l <= liq) return state({ t: e.c.t, price: Math.min(liq, e.c.o), len: e.c.len })
      lastClose = e.c.c
    }
  }
  return state(null)
}

/** Lowest mark low after the entry minute; `len` is the candle length. */
export function lowAfter(candles: Candle[], from: number): { t: number; price: number; len: number } | null {
  const fromMinute = Math.floor(from / MIN) * MIN
  let best: { t: number; price: number; len: number } | null = null
  for (const c of candles) {
    if (c.t > fromMinute && (!best || c.l < best.price)) best = { t: c.t, price: c.l, len: c.len }
  }
  return best
}

export interface CollateralAsset {
  id: string // CoinGecko id
  ticker: string
  symbol: string // Binance USDⓈ-M symbol
  units: number
  entryPrice: number
}

export interface LoanParams {
  entryTime: number
  amount: number
  apr: number
  liqLtv: number
  liqPenalty: number
  collateral: CollateralAsset[]
}

export interface LoanState {
  liquidation: { t: number; len: number; ltv: number; seizedFraction: number } | null
  /** Highest LTV seen since the entry (hourly lows). */
  peak: { t: number; len: number; ltv: number }
}

export function debtAt(l: LoanParams, t: number): number {
  return l.amount * (1 + (l.apr * Math.max(0, t - l.entryTime)) / YEAR)
}

export function collateralValue(l: LoanParams, price: (a: CollateralAsset) => number, keep = 1): number {
  return l.collateral.reduce((sum, a) => sum + a.units * keep * price(a), 0)
}

/** Walks hourly candles; the sum of the lows is a conservative collateral value. */
export function simulateLoan(l: LoanParams, series: Record<string, Candle[]>): LoanState {
  const maps = l.collateral.map((a) => new Map((series[a.symbol] ?? []).map((c) => [c.t, c])))
  const times = [...maps[0].keys()].filter((t) => maps.every((m) => m.has(t))).sort((a, b) => a - b)
  let peak = { t: l.entryTime, len: 0, ltv: l.amount / collateralValue(l, (a) => a.entryPrice) }

  for (const t of times) {
    const len = maps[0].get(t)!.len
    if (t + len <= l.entryTime) continue
    const low = l.collateral.reduce((sum, a, i) => sum + a.units * maps[i].get(t)!.l, 0)
    const ltv = debtAt(l, t + len) / low
    if (ltv > peak.ltv) peak = { t, len, ltv }
    if (ltv >= l.liqLtv) {
      // The liquidator takes debt * (1 + penalty) worth of collateral, valued at the threshold.
      return { liquidation: { t, len, ltv, seizedFraction: Math.min(1, l.liqLtv * (1 + l.liqPenalty)) }, peak }
    }
  }
  return { liquidation: null, peak }
}
