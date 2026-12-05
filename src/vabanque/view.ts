import { portfolio } from '../data/portfolio'
import { COLLATERAL, MMR, PERP_SYMBOL, THESIS } from './config'
import type { Params } from './params'
import { DAY, collateralValue, debtAt, lowAfter, simulateLoan, simulatePerp } from './sim'
import type { Candle, FundingEvent, Liquidation, LoanParams, LoanState, PerpParams, PerpState } from './sim'

/** Prices at the start moment and the loan they allow. */
export interface Setup {
  start: number
  entryPrice: number
  loan: LoanParams
}

export interface History {
  start: number
  sol: Candle[]
  funding: FundingEvent[]
  collateral: Record<string, Candle[]>
  fetchedAt: number
}

export interface Live {
  marks: Record<string, number> // Binance symbol -> mark price
  cg: Record<string, number> // CoinGecko id -> USD
  fetchedAt: number
}

export interface Sim {
  start: number
  perpParams: PerpParams
  perp: PerpState
  loan: LoanState
  bottom: { t: number; price: number; len: number } | null
}

/** The candle walk; depends on data and leverage only, not on the clock. */
export function simulate(params: Params, setup: Setup | null, hist: History | null): Sim | null {
  if (!setup || !hist || setup.start !== params.start || hist.start !== params.start) return null
  const perpParams: PerpParams = {
    entryTime: setup.start,
    entryPrice: setup.entryPrice,
    margin: setup.loan.amount,
    leverage: params.leverage,
    mmr: MMR,
  }
  return {
    start: setup.start,
    perpParams,
    perp: simulatePerp(perpParams, hist.sol, hist.funding),
    loan: simulateLoan(setup.loan, hist.collateral),
    bottom: lowAfter(hist.sol, setup.start),
  }
}

export interface PerpView extends PerpState {
  params: PerpParams
  /** Liquidation seen in live prices, not yet in the candles. */
  pending: boolean
  equity: number | null
  pnl: number | null
  /** Price-only P/L as if the position had never been liquidated. */
  ghostPnl: number | null
  /** How far SOL may still fall before liquidation (negative ratio). */
  liqDistance: number | null
}

export interface LoanView {
  params: LoanParams
  state: LoanState
  assets: { ticker: string; units: number; entryPrice: number; price: number | null }[]
  collEntry: number
  collNow: number | null
  debt: number
  interest: number
  ltvEntry: number
  ltv: number | null
  /** How much the collateral may still fall before the loan is liquidated. */
  headroom: number | null
  pending: boolean
}

export interface View {
  status: 'loading' | 'alive' | 'liquidated'
  sol: number | null
  perp: PerpView | null
  loan: LoanView | null
  bottom: { t: number; price: number; len: number } | null
  portfolio: {
    invested: number
    baseline: number | null
    holdings: number | null
    netWorth: number | null
    opResult: number | null
    atTarget: number | null
  }
  thesis: {
    target: number
    multipleNow: number | null
    needGain: number | null
    progress: number | null
    daysLeft: number
    profitAtTarget: number
  } | null
}

const invested = portfolio.reduce((sum, c) => sum + c.units * c.initialPrice, 0)

export function buildView(sim: Sim | null, setup: Setup | null, hist: History | null, live: Live | null, now: number): View {
  const marks = live?.marks ?? {}
  const cg = live?.cg ?? {}
  const lastClose = hist?.sol.length ? hist.sol[hist.sol.length - 1].c : null
  const sol: number | null = marks[PERP_SYMBOL] ?? cg.solana ?? lastClose
  const empty = { invested, baseline: null, holdings: null, netWorth: null, opResult: null, atTarget: null }
  if (!sim || !setup) return { status: 'loading', sol, perp: null, loan: null, bottom: null, portfolio: empty, thesis: null }

  // Perp
  const pp = sim.perpParams
  const st = sim.perp
  const pending = !st.liquidation && sol != null && sol <= st.liqPrice
  const liquidation: Liquidation | null = st.liquidation ?? (pending && sol != null ? { t: now, price: sol, len: 0 } : null)
  const ghostPnl = sol != null ? st.size * (sol - pp.entryPrice) : null
  const equity = liquidation ? 0 : ghostPnl != null ? st.margin + ghostPnl : null
  const perp: PerpView = {
    ...st,
    liquidation,
    params: pp,
    pending,
    equity,
    pnl: equity != null ? equity - pp.margin : null,
    ghostPnl,
    liqDistance: !liquidation && sol != null && st.liqPrice > 0 ? st.liqPrice / sol - 1 : null,
  }

  // Loan: a liquidation took part of the collateral and cleared the debt
  const ls = sim.loan
  const keep = ls.liquidation ? 1 - ls.liquidation.seizedFraction : 1
  const assets = setup.loan.collateral.map((a) => ({
    ticker: a.ticker,
    units: a.units * keep,
    entryPrice: a.entryPrice,
    price: marks[a.symbol] ?? cg[a.id] ?? null,
  }))
  const collNow = assets.every((a) => a.price != null)
    ? assets.reduce((sum, a) => sum + a.units * (a.price as number), 0)
    : null
  const collEntry = collateralValue(setup.loan, (a) => a.entryPrice)
  const debt = ls.liquidation ? 0 : debtAt(setup.loan, now)
  const ltv = !ls.liquidation && collNow ? debt / collNow : null
  const loan: LoanView = {
    params: setup.loan,
    state: ls,
    assets,
    collEntry,
    collNow,
    debt,
    interest: ls.liquidation ? 0 : debt - setup.loan.amount,
    ltvEntry: setup.loan.amount / collEntry,
    ltv,
    headroom: ltv != null ? 1 - ltv / setup.loan.liqLtv : null,
    pending: ltv != null && ltv >= setup.loan.liqLtv,
  }

  // Thesis: SOL x4 from the entry price
  const target = pp.entryPrice * THESIS.multiple
  const multipleNow = sol != null ? sol / pp.entryPrice : null
  const thesis = {
    target,
    multipleNow,
    needGain: sol != null ? target / sol - 1 : null,
    progress: multipleNow != null ? Math.min(1, Math.max(0, Math.log(multipleNow) / Math.log(THESIS.multiple))) : null,
    daysLeft: Math.max(0, Math.ceil((THESIS.deadline - now) / DAY)),
    profitAtTarget: st.size * (target - pp.entryPrice),
  }

  // Portfolio, priced by CoinGecko like the main page
  const collIds = new Set(COLLATERAL.map((a) => a.id))
  const haveAll = portfolio.every((c) => cg[c.id] != null)
  const baseline = haveAll ? portfolio.reduce((sum, c) => sum + c.units * cg[c.id], 0) : null
  const holdings = haveAll
    ? portfolio.reduce((sum, c) => sum + c.units * (collIds.has(c.id) ? keep : 1) * cg[c.id], 0)
    : null
  const netWorth = holdings != null && equity != null ? holdings + equity - debt : null

  return {
    status: liquidation ? 'liquidated' : 'alive',
    sol,
    perp,
    loan,
    bottom: sim.bottom,
    portfolio: {
      invested,
      baseline,
      holdings,
      netWorth,
      opResult: netWorth != null && baseline != null ? netWorth - baseline : null,
      atTarget: holdings != null ? holdings + st.margin + thesis.profitAtTarget - debt : null,
    },
    thesis,
  }
}
