import { getFx, getPrices, inferAssetFromSymbol } from '@/server/services/marketData'
import {
  benchmarksFor,
  buildCycleMarketContext,
  type ClosePoint,
  type CycleMarketContext,
} from './marketContext'

export interface CyclePeriod {
  peakDate: string
  troughDate: string
}

// 첫 하락일의 전일 종가와 휴장일을 넉넉히 덮도록 고점보다 앞에서부터 받는다.
const LOOKBACK_DAYS = 10

function shiftDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

async function loadCloses(load: () => Promise<ClosePoint[]>, label: string): Promise<ClosePoint[]> {
  try {
    const closes = await load()
    return closes
      .filter((point) => Number.isFinite(point.close))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  } catch (error) {
    console.warn(`[Cycle Market Context] ${label} 시세를 받지 못했습니다:`, error)
    return []
  }
}

export function cycleKey(period: CyclePeriod): string {
  return `${period.peakDate}-${period.troughDate}`
}

/** 모든 구간을 덮는 기간의 시세를 한 번씩만 받아 구간별 비교 수치를 만든다. */
export async function loadCycleMarketContexts(
  symbol: string,
  periods: CyclePeriod[]
): Promise<Record<string, CycleMarketContext>> {
  if (periods.length === 0) return {}

  const market = inferAssetFromSymbol(symbol)
  const from = shiftDate(periods.reduce((min, p) => (p.peakDate < min ? p.peakDate : min), periods[0].peakDate), -LOOKBACK_DAYS)
  const to = shiftDate(periods.reduce((max, p) => (p.troughDate > max ? p.troughDate : max), periods[0].troughDate), 1)
  const definitions = benchmarksFor(market, symbol)

  const [assetCloses, fxRates, ...benchmarkCloses] = await Promise.all([
    loadCloses(async () => {
      const { rows } = await getPrices({ asset: market, symbol, from, to, interval: '1d' })
      return rows.map((row) => ({ date: row.date, close: row.close }))
    }, symbol),
    market === 'KR_STOCK'
      ? Promise.resolve<ClosePoint[]>([])
      : loadCloses(async () => {
          const { rows } = await getFx({ pair: 'USDKRW', from, to, interval: '1d' })
          return rows.map((row) => ({ date: row.date, close: row.rate }))
        }, 'USDKRW'),
    ...definitions.map((definition) =>
      loadCloses(async () => {
        // 지수 기호(^GSPC 등)는 미국 자산 경로로 Yahoo 시세를 그대로 받는다.
        const { rows } = await getPrices({ asset: 'US_STOCK', symbol: definition.yahooSymbol, from, to, interval: '1d' })
        return rows.map((row) => ({ date: row.date, close: row.close }))
      }, definition.label)
    ),
  ])

  const benchmarks = definitions.map((definition, i) => ({ definition, closes: benchmarkCloses[i] ?? [] }))

  return Object.fromEntries(
    periods.map((period) => [
      cycleKey(period),
      buildCycleMarketContext({
        market,
        peakDate: period.peakDate,
        troughDate: period.troughDate,
        assetCloses,
        fxRates,
        benchmarks,
      }),
    ])
  )
}
