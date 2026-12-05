import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { portfolio } from '../data/portfolio'
import { COLLATERAL, LOAN_TERMS, MMR, PERP_SYMBOL, PLAN_LEVERAGE, PLAN_MESSAGES, PLAN_START, THESIS } from './config'
import Controls from './Controls'
import {
  clock,
  date,
  dateTimeSec,
  days,
  duration,
  hm,
  num,
  pct,
  plural,
  price,
  shortDateTime,
  signedUsd,
  usd,
  usdc,
  when,
} from './format'
import { fetchCloseAt, fetchCoinGecko, fetchFunding, fetchMarkHistory, fetchMarks } from './market'
import { readParams, writeParams } from './params'
import type { Params } from './params'
import { MIN } from './sim'
import SolChart from './SolChart'
import { buildView, simulate } from './view'
import type { History, Live, LoanView, PerpView, Setup, View } from './view'

const LIVE_MS = 15_000 // Binance marks
const COINGECKO_EVERY = 4 // live ticks, i.e. once a minute like the main page
const STALE_MS = 3 * 60_000 // only then complain about a failing source
const HISTORY_MS = 3 * 60_000

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function loadSetup(start: number): Promise<Setup> {
  if (start > Date.now()) throw new Error('Start nie może być w przyszłości.')
  const [entryPrice, ...coll] = await Promise.all([
    fetchCloseAt(PERP_SYMBOL, start),
    ...COLLATERAL.map((a) => fetchCloseAt(a.symbol, start)),
  ])
  const collateral = COLLATERAL.map((a, i) => ({ ...a, entryPrice: coll[i] }))
  const value = collateral.reduce((sum, a) => sum + a.units * a.entryPrice, 0)
  return {
    start,
    entryPrice,
    loan: {
      entryTime: start,
      amount: Math.round(LOAN_TERMS.ltv * value * 100) / 100, // whole cents
      apr: LOAN_TERMS.apr,
      liqLtv: LOAN_TERMS.liqLtv,
      liqPenalty: LOAN_TERMS.liqPenalty,
      collateral,
    },
  }
}

async function loadHistory(start: number): Promise<History> {
  const now = Date.now()
  const [sol, funding, coll] = await Promise.all([
    fetchMarkHistory(PERP_SYMBOL, start, now, true),
    fetchFunding(PERP_SYMBOL, start),
    Promise.all(COLLATERAL.map((a) => fetchMarkHistory(a.symbol, start, now, false))),
  ])
  const collateral = Object.fromEntries(COLLATERAL.map((a, i) => [a.symbol, coll[i]]))
  return { start, sol, funding, collateral, fetchedAt: now }
}

type Tone = '' | 'pos' | 'neg' | 'warn' | 'muted'
/** Green/red by sign; values that would display as zero stay neutral. */
const tone = (v: number | null | undefined): Tone =>
  v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'pos' : 'neg'

export default function VaBanque() {
  const [params, setParams] = useState<Params>(() => readParams(window.location.search))
  const [setup, setSetup] = useState<Setup | null>(null)
  const [hist, setHist] = useState<History | null>(null)
  const [dataError, setDataError] = useState<string | null>(null)
  const [live, setLive] = useState<Live | null>(null)
  const [liveErrors, setLiveErrors] = useState<string[]>([])
  const [now, setNow] = useState(() => Date.now())

  const changeParams = (next: Params) => {
    setParams(next)
    window.history.replaceState(null, '', window.location.pathname + writeParams(next))
  }

  // Prices at the start + candles since then; refreshed every few minutes.
  useEffect(() => {
    let active = true
    let current: Setup | null = null
    setSetup(null)
    setHist(null)
    setDataError(null)
    const run = async () => {
      try {
        const [s, h] = await Promise.all([current ?? loadSetup(params.start), loadHistory(params.start)])
        if (!active) return
        current = s
        setSetup(s)
        setHist(h)
        setDataError(null)
      } catch (e) {
        if (active) setDataError(errMsg(e))
      }
    }
    run()
    const id = window.setInterval(run, HISTORY_MS)
    return () => {
      active = false
      window.clearInterval(id)
    }
  }, [params.start])

  // Live prices; keeps the last good values when a source fails.
  useEffect(() => {
    let active = true
    let tick = 0
    let marksOk = 0
    let cgOk = 0
    const run = async () => {
      const withCg = tick++ % COINGECKO_EVERY === 0
      const [m, g] = await Promise.allSettled([
        fetchMarks([PERP_SYMBOL, ...COLLATERAL.map((a) => a.symbol)]),
        withCg ? fetchCoinGecko([...portfolio.map((c) => c.id), 'solana']) : Promise.resolve(null),
      ])
      if (!active) return
      const t = Date.now()
      const marks = m.status === 'fulfilled' ? m.value : null
      const cg = g.status === 'fulfilled' ? g.value : null
      if (marks) marksOk = t
      if (cg) cgOk = t
      const errors: string[] = []
      if (m.status === 'rejected' && t - marksOk > STALE_MS) errors.push(`Binance: ${errMsg(m.reason)}`)
      if (g.status === 'rejected' && t - cgOk > STALE_MS) errors.push(`CoinGecko: ${errMsg(g.reason)}`)
      setLiveErrors(errors)
      if (!marks && !cg) return
      setLive((prev) => ({
        marks: { ...prev?.marks, ...marks },
        cg: { ...prev?.cg, ...cg },
        fetchedAt: marks ? t : prev?.fetchedAt ?? t,
      }))
    }
    run()
    const id = window.setInterval(run, LIVE_MS)
    const clockId = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      active = false
      window.clearInterval(id)
      window.clearInterval(clockId)
    }
  }, [])

  const sim = useMemo(() => simulate(params, setup, hist), [params, setup, hist])
  const view = useMemo(() => buildView(sim, setup, hist, live, now), [sim, setup, hist, live, now])
  const livePoint = useMemo(() => {
    const p = live?.marks[PERP_SYMBOL]
    return live && p != null ? { t: live.fetchedAt, price: p } : null
  }, [live])

  const { perp, loan, thesis } = view
  const liquidated = view.status === 'liquidated'

  return (
    <div className="vb">
      <div className="vb-wrap">
        <div className="vb-top">
          <a href="/">← Diego 40</a>
          <span className="vb-live">
            <span className={`vb-dot${liveErrors.length ? ' warn' : ''}`} />
            {live ? `live · ${clock(live.fetchedAt)}` : 'łączenie…'}
          </span>
        </div>
        {liveErrors.length > 0 && <div className="vb-alert">Problem z cenami live: {liveErrors.join(' · ')}</div>}

        <header className="vb-header">
          <h1 className="vb-title">OPERACJA VA BANQUE</h1>
          <p className="vb-subtitle">
            live papertrading · long SOL {params.leverage}× za USDC pożyczone pod zastaw $TRUMP + $FARTCOIN
          </p>
        </header>

        <Controls params={params} onChange={changeParams} />

        <Hero view={view} leverage={params.leverage} start={params.start} now={now} error={dataError} />

        <div className="vb-grid">
          <LoanCard loan={loan} />
          <PerpCard perp={perp} sol={view.sol} leverage={params.leverage} start={params.start} />
          <Card step={3} title="Portfel Diego">
            <Row k="Teraz, z operacją" v={<b>{usd(view.portfolio.netWorth)}</b>} sub="memecoiny + pozycja − dług" />
            <Row k="Gdyby nic nie robić" v={usd(view.portfolio.baseline)} sub="te same memecoiny, bez pożyczki" />
            <Row
              k="Wynik operacji"
              v={signedUsd(view.portfolio.opResult)}
              sub={
                view.portfolio.opResult != null && view.portfolio.baseline
                  ? `${pct(view.portfolio.opResult / view.portfolio.baseline)} portfela`
                  : undefined
              }
              tone={tone(view.portfolio.opResult)}
            />
            <Row
              k="Break-even (wkład)"
              v={usd(view.portfolio.invested)}
              sub={
                view.portfolio.netWorth != null
                  ? `brakuje ${usd(view.portfolio.invested - view.portfolio.netWorth)}`
                  : undefined
              }
            />
            <p className="vb-note">Memecoiny wyceniane z CoinGecko, tak jak na stronie głównej.</p>
          </Card>
          <Card step={4} title={`Teza: SOL ×${THESIS.multiple} do końca 2027`}>
            {!thesis ? (
              <Loading />
            ) : (
              <>
                <div className="vb-big">
                  {thesis.needGain == null ? '—' : thesis.needGain > 0 ? pct(thesis.needGain, 1) : `×${THESIS.multiple} ✓`}
                </div>
                <div className="vb-big-sub">
                  {thesis.needGain != null && thesis.needGain > 0
                    ? `tyle musi jeszcze urosnąć SOL · zostało ${days(thesis.daysLeft)}`
                    : 'SOL jest powyżej celu'}
                </div>
                <ThesisBar progress={thesis.progress} />
                <Row k="Cel" v={price(thesis.target)} sub={`×${THESIS.multiple} od wejścia, do ${date(THESIS.deadline)}`} />
                <Row k="SOL teraz" v={price(view.sol)} sub={`×${num(thesis.multipleNow, 3)} od wejścia`} />
                <Row
                  k={`Zysk pozycji przy ×${THESIS.multiple}`}
                  v={signedUsd(thesis.profitAtTarget)}
                  sub={liquidated ? 'przepadł razem z pozycją' : `${THESIS.multiple - 1} × nominał`}
                  tone={liquidated ? 'muted' : 'pos'}
                  strike={liquidated}
                />
                <Row
                  k={`Portfel przy ×${THESIS.multiple}`}
                  v={usd(view.portfolio.atTarget)}
                  sub={[
                    liquidated ? 'gdyby pozycja żyła' : 'przy dzisiejszych cenach memecoinów',
                    params.start === PLAN_START && params.leverage === PLAN_LEVERAGE ? `plan: ${usd(THESIS.planPortfolio)}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  tone={liquidated ? 'muted' : ''}
                />
              </>
            )}
          </Card>
        </div>

        <section className="vb-card vb-chart-card">
          <h2>SOL/USDT · cena mark od startu</h2>
          {hist && perp && hist.start === params.start ? (
            <SolChart
              candles={hist.sol}
              start={params.start}
              entryPrice={perp.params.entryPrice}
              liqPrice={perp.liqPrice}
              liquidation={perp.liquidation}
              live={livePoint}
            />
          ) : (
            <Loading />
          )}
          <p className="vb-note">
            Linia: zamknięcia świec, pasmo: zakres min–max (1 min przez pierwsze ~25 h, potem 1 h). Czerwona kropka:
            likwidacja.
          </p>
        </section>

        <section className="vb-card vb-plan">
          <h2>Plan · 04.12.2026</h2>
          {PLAN_MESSAGES.map((m) => (
            <div className="vb-bubble" key={m.time}>
              <div className="vb-bubble-meta">{m.time}</div>
              {m.text}
            </div>
          ))}
        </section>

        <section className="vb-card vb-assume">
          <h2>Założenia i źródła</h2>
          <ul>
            <li>
              Pozycja: Binance USDⓈ-M Futures, SOLUSDT perpetual, margin izolowany. Wejście po ostatniej cenie z minuty
              startu, margin = pożyczone USDC, nominał = margin × dźwignia.
            </li>
            <li>
              Likwidacja na cenie mark (świece 1-minutowe przez pierwsze ~25 h, potem godzinowe), depozyt podtrzymujący{' '}
              {pct(MMR, 1, false)} nominału. Funding według historycznych stawek Binance, opłaty transakcyjne pominięte.
            </li>
            <li>
              Pożyczka: {pct(LOAN_TERMS.ltv, 0, false)} wartości {COLLATERAL.map((a) => a.ticker).join(' + ')} w chwili
              startu (zaokrąglone do centa), oprocentowanie {pct(LOAN_TERMS.apr, 0, false)} rocznie, likwidacja przy LTV{' '}
              {pct(LOAN_TERMS.liqLtv, 0, false)} z karą {pct(LOAN_TERMS.liqPenalty, 0, false)}. Oprocentowanie, próg i kara
              to założenia, nie konkretny protokół. Zabezpieczenie wyceniane cenami mark z Binance.
            </li>
            <li>Ceny z Binance odświeżają się co 15 s, wycena memecoinów co minutę, historia świec co 3 min.</li>
            <li>To papertrading: żadne prawdziwe USDC nie ucierpiały. Nie jest to porada inwestycyjna.</li>
          </ul>
        </section>

        <footer className="vb-footer">
          <a href="/">← wróć do Diego 40</a>
        </footer>
      </div>
    </div>
  )
}

function Hero({ view, leverage, start, now, error }: { view: View; leverage: number; start: number; now: number; error: string | null }) {
  const p = view.perp
  if (!p) {
    return (
      <section className={`vb-hero ${error ? 'error' : 'loading'}`}>
        <p className="vb-hero-lead">{error ? 'Nie udało się pobrać danych z Binance' : 'Liczę, czy pozycja jeszcze żyje…'}</p>
        {error && <p className="vb-hero-detail">{error}. Kolejna próba za kilka minut.</p>}
      </section>
    )
  }

  const entry = p.params.entryPrice
  const why = (
    <p className="vb-why">
      <b>Dlaczego?</b> Przy dźwigni {leverage}× własny wkład to 1/{leverage} nominału ({pct(1 / leverage, 2, false)}),
      więc każdy 1% ruchu SOL to {num(leverage, 0)}% marginu.{' '}
      {p.liqPrice > 0
        ? `Giełda zamyka pozycję, gdy z marginu zostaje już tylko depozyt podtrzymujący (${pct(MMR, 1, false)} nominału), czyli tu przy spadku SOL o ${pct(1 - p.liqPrice / entry, 2, false)} od ceny wejścia, do ${price(p.liqPrice)}.`
        : 'Przy 1× pozycję zlikwidowałby dopiero spadek SOL do zera.'}
    </p>
  )

  if (p.liquidation) {
    const l = p.liquidation
    const liqWhen = p.pending
      ? 'Przed chwilą'
      : l.len > MIN
        ? `${date(l.t)}, między ${hm(l.t)} a ${hm(l.t + l.len)}`
        : shortDateTime(l.t)
    const bottom = view.bottom && view.bottom.t > l.t && view.bottom.price < l.price ? view.bottom : null
    return (
      <section className="vb-hero liquidated">
        <div className="vb-stamp">ZLIKWIDOWANA</div>
        <p className="vb-hero-lead">
          Long SOL {leverage}× przeżył{' '}
          <b>
            {l.len > 0 ? 'ok. ' : ''}
            {duration((p.pending ? now : l.t) - start)}
          </b>
          .
        </p>
        <p className="vb-hero-detail">
          {liqWhen}: cena mark SOL spadła poniżej {price(l.price)} ({pct(l.price / entry - 1)} od wejścia po {price(entry)}).
          Margin {usdc(p.params.margin)} przepadł, dług {usdc(p.params.margin)} został.
        </p>
        {bottom && (
          <p className="vb-hero-detail">
            A potem było jeszcze gorzej: dno {price(bottom.price)} ({when(bottom.t, bottom.len)},{' '}
            {pct(bottom.price / entry - 1)} od wejścia).
          </p>
        )}
        {why}
      </section>
    )
  }

  return (
    <section className="vb-hero alive">
      <div className="vb-stamp">AKTYWNA</div>
      <div className={`vb-pnl ${tone(p.pnl)}`}>
        {usdc(p.pnl, 2, true)}
        <span>{pct(p.pnl != null ? p.pnl / p.params.margin : null)} marginu</span>
      </div>
      <p className="vb-hero-detail">
        Pozycja żyje od {duration(now - start)}.{' '}
        {p.liqDistance != null ? (
          <>
            Do likwidacji SOL musi spaść o <b>{pct(-p.liqDistance, 2, false)}</b>, do {price(p.liqPrice)}.
          </>
        ) : (
          'Likwidacji nie widać w zasięgu.'
        )}
      </p>
      {why}
    </section>
  )
}

function LoanCard({ loan }: { loan: LoanView | null }) {
  const title = 'Pożyczka pod zastaw'
  if (!loan) {
    return (
      <Card step={1} title={title}>
        <Loading />
      </Card>
    )
  }
  const p = loan.params
  const liq = loan.state.liquidation
  const badge: [string, Tone] = liq
    ? ['ZLIKWIDOWANA', 'neg']
    : loan.pending
      ? ['LIKWIDACJA', 'neg']
      : loan.ltv != null && loan.ltv >= p.liqLtv * 0.8
        ? ['ZAGROŻONA', 'warn']
        : ['OK', 'pos']
  const collChange = loan.collNow != null ? loan.collNow / loan.collEntry - 1 : null
  return (
    <Card step={1} title={title} badge={badge}>
      {loan.assets.map((a) => (
        <Row
          key={a.ticker}
          k={`${a.ticker} × ${num(a.units, a.units < 10 ? 4 : 2)}`}
          v={usd(a.price != null ? a.units * a.price : null)}
          sub={`${price(a.entryPrice)} → ${price(a.price)}`}
        />
      ))}
      <Row
        k="Zabezpieczenie"
        v={usd(loan.collNow)}
        sub={`na starcie ${usd(loan.collEntry)} · ${pct(collChange, 1)}`}
        tone={tone(collChange)}
      />
      <Row
        k="Dług"
        v={liq ? 'spłacony' : usdc(loan.debt, 4)}
        sub={liq ? 'z zabranego zabezpieczenia' : `${usdc(p.amount)} + odsetki ${pct(p.apr, 0, false)} rocznie`}
      />
      <Row
        k="LTV"
        v={liq ? '—' : pct(loan.ltv, 1, false)}
        sub={`na starcie ${pct(loan.ltvEntry, 1, false)} · likwidacja przy ${pct(p.liqLtv, 0, false)}`}
        tone={badge[1] === 'pos' ? '' : badge[1]}
      />
      {!liq && <LtvBar ltv={loan.ltv} start={loan.ltvEntry} liq={p.liqLtv} />}
      <p className="vb-note">
        {liq
          ? `Zlikwidowana ${when(liq.t, liq.len)}: LTV doszło do ${pct(liq.ltv, 1, false)}, likwidator zabrał ${pct(liq.seizedFraction, 1, false)} zabezpieczenia.`
          : loan.pending
            ? 'LTV przekroczyło próg: pożyczka właśnie idzie pod młotek.'
            : `Zabezpieczenie może jeszcze stanieć o ${pct(loan.headroom, 1, false)}, zanim pożyczka pójdzie pod młotek. Najwyższe LTV od startu: ${pct(loan.state.peak.ltv, 1, false)}${loan.state.peak.len ? ` (${when(loan.state.peak.t, loan.state.peak.len)})` : ''}.`}
      </p>
    </Card>
  )
}

function PerpCard({ perp, sol, leverage, start }: { perp: PerpView | null; sol: number | null; leverage: number; start: number }) {
  const title = `Long SOL ${leverage}× (perp)`
  if (!perp) {
    return (
      <Card step={2} title={title}>
        <Loading />
      </Card>
    )
  }
  const entry = perp.params.entryPrice
  const liquidated = perp.liquidation != null
  return (
    <Card step={2} title={title} badge={liquidated ? ['ZLIKWIDOWANA', 'neg'] : ['AKTYWNA', 'pos']}>
      <Row k="Wejście" v={price(entry)} sub={dateTimeSec(start)} />
      <Row k="Wielkość" v={`${num(perp.size, 4)} SOL`} sub={`nominał ${usd(perp.notional)}`} />
      <Row k="Margin" v={usdc(perp.params.margin)} sub={`izolowany, dźwignia ${leverage}×`} />
      <Row
        k="Cena likwidacji"
        v={perp.liqPrice > 0 ? price(perp.liqPrice) : 'brak'}
        sub={perp.liqPrice > 0 ? `${pct(perp.liqPrice / entry - 1)} od wejścia` : 'przy 1× dopiero SOL = $0'}
        tone="neg"
      />
      <Row
        k="SOL teraz (mark)"
        v={price(sol)}
        sub={`${pct(sol != null ? sol / entry - 1 : null)} od wejścia`}
        tone={tone(sol != null ? sol - entry : null)}
      />
      <Row
        k="Funding"
        v={usdc(-perp.fundingPaid, 4, true)}
        sub={
          perp.fundingCount
            ? plural(perp.fundingCount, 'rozliczenie', 'rozliczenia', 'rozliczeń')
            : liquidated
              ? 'nie dożyła pierwszego rozliczenia'
              : 'jeszcze bez rozliczenia'
        }
      />
      <Row
        k="Wynik"
        v={usdc(perp.pnl, 2, true)}
        sub={liquidated ? 'cały margin przepadł' : `ROE ${pct(perp.pnl != null ? perp.pnl / perp.params.margin : null)}`}
        tone={tone(perp.pnl)}
      />
      <Row k="Bez likwidacji" v={signedUsd(perp.ghostPnl)} sub="hipotetycznie, sama zmiana ceny" tone="muted" />
    </Card>
  )
}

function Card({ step, title, badge, children }: { step?: number; title: string; badge?: [string, Tone]; children: ReactNode }) {
  return (
    <section className="vb-card">
      <h2>
        {step != null && <span className="vb-step">{step}</span>}
        {title}
        {badge && <span className={`vb-badge ${badge[1]}`}>{badge[0]}</span>}
      </h2>
      {children}
    </section>
  )
}

function Row({ k, v, sub, tone: t = '', strike = false }: { k: ReactNode; v: ReactNode; sub?: ReactNode; tone?: Tone; strike?: boolean }) {
  return (
    <div className="vb-row">
      <span className="vb-k">{k}</span>
      <span className={`vb-v ${t}`}>
        <span className={strike ? 'vb-strike' : undefined}>{v}</span>
        {sub != null && sub !== '' && <span className="vb-sub">{sub}</span>}
      </span>
    </div>
  )
}

function LtvBar({ ltv, start, liq }: { ltv: number | null; start: number; liq: number }) {
  const max = liq * 1.25
  const at = (x: number) => `${Math.min(100, Math.max(0, (x / max) * 100))}%`
  const color = ltv == null ? 'var(--dim)' : ltv >= liq ? 'var(--red)' : ltv >= liq * 0.8 ? 'var(--amber)' : 'var(--green)'
  return (
    <div className="vb-bar" role="img" aria-label={`LTV ${pct(ltv, 1, false)}, próg likwidacji ${pct(liq, 0, false)}`}>
      <div className="vb-bar-fill" style={{ width: at(ltv ?? 0), background: color }} />
      <div className="vb-bar-mark" style={{ left: at(start) }}>
        <span>start {pct(start, 0, false)}</span>
      </div>
      <div className="vb-bar-mark danger" style={{ left: at(liq) }}>
        <span>likwidacja {pct(liq, 0, false)}</span>
      </div>
    </div>
  )
}

function ThesisBar({ progress }: { progress: number | null }) {
  return (
    <div className="vb-bar" role="img" aria-label={`Postęp do celu ×${THESIS.multiple}: ${pct(progress, 0, false)} (skala logarytmiczna)`}>
      <div className="vb-bar-fill thesis" style={{ width: `${(progress ?? 0) * 100}%` }} />
      <div className="vb-bar-mark first" style={{ left: '0%' }}>
        <span>×1</span>
      </div>
      <div className="vb-bar-mark" style={{ left: '50%' }}>
        <span>×2</span>
      </div>
      <div className="vb-bar-mark last" style={{ left: '100%' }}>
        <span>×4</span>
      </div>
    </div>
  )
}

function Loading() {
  return <p className="vb-loading">Ładuję dane…</p>
}
