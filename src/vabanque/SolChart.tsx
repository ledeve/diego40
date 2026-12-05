import { useMemo } from 'react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { chartTick, dateTime, price, usdShort } from './format'
import { offsetAt } from './params'
import { MIN } from './sim'
import type { Candle, Liquidation } from './sim'

const TIME_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10_080, 20_160, 43_200].map((m) => m * MIN)

/** Round Warsaw-time ticks (full hours, midnights) with about `target` of them. */
function timeTicks(t0: number, t1: number, target = 7): { ticks: number[]; step: number } {
  const step = TIME_STEPS.find((s) => (t1 - t0) / s <= target) ?? TIME_STEPS[TIME_STEPS.length - 1]
  const off = offsetAt(t0)
  const ticks: number[] = []
  for (let t = Math.ceil((t0 + off) / step) * step - off; t <= t1; t += step) ticks.push(t)
  return { ticks, step }
}

/** Round price ticks covering [lo, hi]. */
function priceTicks(lo: number, hi: number, count = 5): { domain: [number, number]; ticks: number[] } {
  const raw = (hi - lo) / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(10)))
  return { domain: [start, end], ticks }
}

interface Props {
  candles: Candle[]
  start: number
  entryPrice: number
  liqPrice: number
  liquidation: Liquidation | null
  live: { t: number; price: number } | null
}

interface Point {
  t: number
  close: number
  range: [number, number]
}

const MAX_POINTS = 600
const AXIS = { fill: '#55556e', fontSize: 10 }

export default function SolChart({ candles, start, entryPrice, liqPrice, liquidation, live }: Props) {
  const data = useMemo(() => {
    const startMinute = Math.floor(start / MIN) * MIN
    const src = candles.filter((c) => c.t > startMinute)
    const step = Math.max(1, Math.ceil(src.length / MAX_POINTS))
    const out: Point[] = [{ t: start, close: entryPrice, range: [entryPrice, entryPrice] }]
    for (let i = 0; i < src.length; i += step) {
      const chunk = src.slice(i, i + step)
      let lo = Infinity
      let hi = -Infinity
      for (const c of chunk) {
        lo = Math.min(lo, c.l)
        hi = Math.max(hi, c.h)
      }
      const last = chunk[chunk.length - 1]
      out.push({ t: last.t, close: last.c, range: [lo, hi] })
    }
    if (live && live.t > out[out.length - 1].t) out.push({ t: live.t, close: live.price, range: [live.price, live.price] })
    return out
  }, [candles, start, entryPrice, live])

  const showLiq = liqPrice > 0
  let lo = Math.min(...data.map((p) => p.range[0]), entryPrice)
  let hi = Math.max(...data.map((p) => p.range[1]), entryPrice)
  if (showLiq) lo = Math.min(lo, liqPrice)
  const pad = (hi - lo) * 0.04 || entryPrice * 0.01
  const y = priceTicks(lo - pad, hi + pad)
  const x = timeTicks(data[0].t, data[data.length - 1].t)

  return (
    <div className="vb-chart">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 16, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#14142a" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            ticks={x.ticks}
            tickFormatter={(t: number) => chartTick(t, x.step)}
            tick={AXIS}
            stroke="#22223a"
            minTickGap={24}
          />
          <YAxis domain={y.domain} ticks={y.ticks} tickFormatter={usdShort} tick={AXIS} stroke="#22223a" width={56} />
          <Tooltip
            cursor={{ stroke: '#33334d' }}
            content={({ active, payload }) => {
              const p = active && payload?.length ? (payload[0].payload as Point) : null
              return p ? (
                <div className="vb-tip">
                  <div>{dateTime(p.t)}</div>
                  <b>{price(p.close)}</b>
                </div>
              ) : null
            }}
          />
          <Area dataKey="range" stroke="none" fill="#00ccff" fillOpacity={0.12} isAnimationActive={false} />
          <Line dataKey="close" stroke="#00ccff" strokeWidth={1.6} dot={false} isAnimationActive={false} />
          <ReferenceLine
            y={entryPrice}
            stroke="#a78bfa"
            strokeDasharray="4 4"
            label={{ value: `wejście ${price(entryPrice)}`, position: 'insideTopRight', fill: '#a78bfa', fontSize: 10 }}
          />
          {showLiq && (
            <ReferenceLine
              y={liqPrice}
              stroke="#ff4466"
              strokeDasharray="4 4"
              label={{ value: `likwidacja ${price(liqPrice)}`, position: 'insideBottomRight', fill: '#ff4466', fontSize: 10 }}
            />
          )}
          {liquidation && (
            <ReferenceDot x={liquidation.t} y={liquidation.price} r={5} fill="#ff4466" stroke="#fff" strokeWidth={1.5} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
