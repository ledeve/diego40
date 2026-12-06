import { portfolio } from '../data/portfolio'

// Fixed terms of the strategy. The start moment and the leverage are page
// parameters (see params.ts); prices at the start are fetched from Binance.

const unitsOf = (id: string): number => {
  const coin = portfolio.find((c) => c.id === id)
  if (!coin) throw new Error(`Brak ${id} w src/data/portfolio.ts`)
  return coin.units
}

/** Default start: 05.12.2026 16:00 Polish time. */
export const DEFAULT_START = Date.UTC(2026, 11, 5, 15, 0, 0)
/** The plan message, 04.12.2026 23:16:55 Polish time (a preset). */
export const PLAN_START = Date.UTC(2026, 11, 4, 22, 16, 55)
/** Earliest start: TRUMPUSDT perp is listed on Binance from 18.01.2025. */
export const MIN_START = Date.UTC(2025, 0, 19)

export const DEFAULT_LEVERAGE = 20
export const PLAN_LEVERAGE = 30
export const MAX_LEVERAGE = 100
export const LEVERAGE_PRESETS = [2, 5, 10, 20, 30, 50, 100]

export const PERP_SYMBOL = 'SOLUSDT' // Binance USDⓈ-M perpetual
/** Maintenance margin rate (assumption: Binance's first bracket for small positions). */
export const MMR = 0.005

/** Loan terms: borrow LTV × collateral value at the start. Assumptions except the 30%. */
export const LOAN_TERMS = { ltv: 0.3, apr: 0.1, liqLtv: 0.5, liqPenalty: 0.05 }

export const COLLATERAL = [
  { id: 'official-trump', ticker: '$TRUMP', symbol: 'TRUMPUSDT', units: unitsOf('official-trump') },
  { id: 'fartcoin', ticker: '$FARTCOIN', symbol: 'FARTCOINUSDT', units: unitsOf('fartcoin') },
]

export const THESIS = {
  multiple: 4,
  deadline: Date.UTC(2027, 11, 31, 22, 59, 59), // 31.12.2027 23:59:59 Polish time
  planPortfolio: 195.24, // whole portfolio at SOL x4, per the plan
}

export const PLAN_MESSAGES = [
  {
    time: '23:16:12',
    text: 'IMO sprawa nie jest jeszcze przegrana, ale nie ma co już pierdolić się w tańcu i trzeba zagrać va banque. Pod zastaw $TRUMP i $FARTCOIN (teraz łącznie jakieś $5,6) możesz wziąć pożyczkę i uwolnić od ręki jakieś 1,7 USDC płynności przy 30% LTV, bez konieczności likwidacji jakiejkolwiek pozycji w swoim zdywersyfikowanym portfelu.',
  },
  {
    time: '23:16:55',
    text: 'Tę kasę wykorzystujesz jako margin do otwarcia pozycji long na $SOL poprzez kontrakty perpetual z dźwignią 30×, z nominalną ekspozycją na poziomie $51. Jeśli kurs SOL/USD wzrośnie do końca 2027 r. czterokrotnie, jesteśmy do przodu jakieś $153 na tej operacji, a cały portfel będzie na poziomie $195,24, czyli praktycznie wracamy do break-even.',
  },
]
