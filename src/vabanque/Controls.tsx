import { useEffect, useState } from 'react'
import { DEFAULT_START, LEVERAGE_PRESETS, MAX_LEVERAGE, MIN_START, PLAN_LEVERAGE, PLAN_START } from './config'
import { date, dateTimeSec, shortDateTimeSec } from './format'
import { clampLeverage, fromWarsawLocal, toWarsawLocal } from './params'
import type { Params } from './params'

interface Props {
  params: Params
  onChange: (next: Params) => void
}

export default function Controls({ params, onChange }: Props) {
  const [draft, setDraft] = useState(() => toWarsawLocal(params.start))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(toWarsawLocal(params.start))
    setError(null)
  }, [params.start])

  const applyDraft = () => {
    const t = fromWarsawLocal(draft)
    if (t == null) return setError('Nieprawidłowa data.')
    if (t > Date.now()) return setError('Start nie może być w przyszłości.')
    if (t < MIN_START) return setError(`Najwcześniej ${date(MIN_START)} (wtedy wszedł TRUMPUSDT).`)
    onChange({ ...params, start: t })
  }

  return (
    <section className="vb-controls" aria-label="Parametry papertradingu">
      <div className="vb-control">
        <div className="vb-control-label">Start papertradingu</div>
        <div className="vb-chips">
          <button
            type="button"
            className={params.start === DEFAULT_START ? 'on' : ''}
            onClick={() => onChange({ ...params, start: DEFAULT_START })}
          >
            {shortDateTimeSec(DEFAULT_START)}
          </button>
          <button
            type="button"
            className={params.start === PLAN_START ? 'on' : ''}
            onClick={() => onChange({ ...params, start: PLAN_START })}
          >
            Plan · {shortDateTimeSec(PLAN_START)}
          </button>
          <button type="button" onClick={() => onChange({ ...params, start: Math.floor(Date.now() / 1000) * 1000 })}>
            Teraz
          </button>
        </div>
        <form
          className="vb-custom"
          onSubmit={(e) => {
            e.preventDefault()
            applyDraft()
          }}
        >
          <input
            type="datetime-local"
            step={1}
            value={draft}
            min={toWarsawLocal(MIN_START)}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Własny moment startu, czas polski"
          />
          <button type="submit">Ustaw</button>
        </form>
        <div className={`vb-control-note${error ? ' neg' : ''}`}>
          {error ?? `Start: ${dateTimeSec(params.start)} (czas polski)`}
        </div>
      </div>

      <div className="vb-control">
        <div className="vb-control-label">
          Dźwignia <b>{params.leverage}×</b>
        </div>
        <div className="vb-chips">
          {LEVERAGE_PRESETS.map((l) => (
            <button
              key={l}
              type="button"
              className={params.leverage === l ? 'on' : ''}
              onClick={() => onChange({ ...params, leverage: l })}
            >
              {l}×
            </button>
          ))}
        </div>
        <input
          type="range"
          min={1}
          max={MAX_LEVERAGE}
          step={1}
          value={params.leverage}
          onChange={(e) => onChange({ ...params, leverage: clampLeverage(Number(e.target.value)) })}
          aria-label="Dźwignia"
        />
        <div className="vb-control-note">Nominał = pożyczone USDC × dźwignia. Plan zakładał {PLAN_LEVERAGE}×.</div>
      </div>
    </section>
  )
}
