'use client'

import type { CycleMarketContext } from '../lib/marketContext'

function formatPercent(value: number | null): string {
  if (value === null) return '–'
  const percent = value * 100
  return `${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`
}

function changeColor(value: number | null): string {
  if (value === null) return 'text-muted-foreground'
  return value < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
}

function Figure({ label, value }: { label: string; value: number | null }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-bold tabular-nums ${changeColor(value)}`}>{formatPercent(value)}</span>
    </span>
  )
}

interface CycleMarketContextViewProps {
  context: CycleMarketContext | undefined
  isLoading: boolean
}

/** AI 없이 일별 종가로 계산한 같은 기간 시장 비교 */
export function CycleMarketContextView({ context, isLoading }: CycleMarketContextViewProps) {
  if (!context) {
    return isLoading ? <p className="text-xs text-muted-foreground">같은 기간 시장 수치를 계산하는 중…</p> : null
  }

  const hasFigures = context.assetChange !== null || context.benchmarks.some((b) => b.change !== null)
  if (!hasFigures) return <p className="text-xs text-muted-foreground">같은 기간 비교 시세를 받지 못했습니다.</p>

  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <Figure label={context.assetCurrency === 'USD' ? '종목(달러)' : '종목'} value={context.assetChange} />
        {context.fxChange !== null && <Figure label="원/달러 환율" value={context.fxChange} />}
        {context.benchmarks.map((benchmark) => (
          <Figure key={benchmark.id} label={benchmark.label} value={benchmark.change} />
        ))}
      </div>

      {context.sharpDropDays.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold text-muted-foreground">하루 하락폭이 가장 컸던 날</span>
          <ul className="flex flex-col gap-0.5">
            {context.sharpDropDays.map((day) => (
              <li key={day.date} className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span className="font-mono text-foreground/80">{day.date}</span>
                <span className={`font-bold ${changeColor(day.change)}`}>{formatPercent(day.change)}</span>
                {context.primaryBenchmarkLabel && (
                  <span className="text-muted-foreground">
                    {context.primaryBenchmarkLabel} {formatPercent(day.benchmarkChange)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <span className="text-[11px] text-muted-foreground">고점일·저점일 종가 기준 계산 (휴장일은 직전 거래일)</span>
    </div>
  )
}
