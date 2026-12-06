/**
 * 하락 구간을 같은 기간의 기준 지수·환율과 비교하는 순수 계산.
 * 날짜에 시세가 없으면(휴장일) 그 날짜 이전의 가장 가까운 종가를 쓴다.
 */

export interface ClosePoint {
  date: string
  close: number
}

export type BenchmarkId = 'sp500' | 'nasdaq100' | 'kospi' | 'kosdaq'

export interface BenchmarkDefinition {
  id: BenchmarkId
  label: string
  yahooSymbol: string
}

export interface BenchmarkChange {
  id: BenchmarkId
  label: string
  change: number | null
}

export interface SharpDropDay {
  date: string
  change: number
  /** 같은 날 대표 지수의 등락률. 그날 지수 시세가 없으면 null */
  benchmarkChange: number | null
}

export interface CycleMarketContext {
  /** 종목 자체 통화 기준 등락률: 미국 자산은 달러, 한국 자산은 원화 */
  assetChange: number | null
  assetCurrency: 'USD' | 'KRW'
  /** 원/달러 환율 등락률. 원화 자산이면 null */
  fxChange: number | null
  benchmarks: BenchmarkChange[]
  /** 하락일 비교에 쓴 대표 지수 이름 */
  primaryBenchmarkLabel: string | null
  sharpDropDays: SharpDropDay[]
}

export type MarketKind = 'US_STOCK' | 'KR_STOCK' | 'GOLD'

const SP500: BenchmarkDefinition = { id: 'sp500', label: 'S&P 500', yahooSymbol: '^GSPC' }
const NASDAQ100: BenchmarkDefinition = { id: 'nasdaq100', label: '나스닥 100', yahooSymbol: '^NDX' }
const KOSPI: BenchmarkDefinition = { id: 'kospi', label: '코스피', yahooSymbol: '^KS11' }
const KOSDAQ: BenchmarkDefinition = { id: 'kosdaq', label: '코스닥', yahooSymbol: '^KQ11' }

const SHARP_DROP_DAY_COUNT = 3

/** 자산 종류별 기준 지수. 첫 번째가 하락일 비교에 쓰는 대표 지수다. 금은 비교할 주가지수를 두지 않는다. */
export function benchmarksFor(market: MarketKind, symbol: string): BenchmarkDefinition[] {
  if (market === 'US_STOCK') return [SP500, NASDAQ100]
  if (market === 'KR_STOCK') return symbol.trim().toUpperCase().endsWith('.KQ') ? [KOSDAQ] : [KOSPI]
  return []
}

/** date 이하에서 가장 늦은 종가. 시세가 오름차순이라고 가정한다. */
export function closeOnOrBefore(series: ClosePoint[], date: string): number | null {
  let found: number | null = null
  for (const point of series) {
    if (point.date > date) break
    found = point.close
  }
  return found
}

export function periodChange(series: ClosePoint[], fromDate: string, toDate: string): number | null {
  const start = closeOnOrBefore(series, fromDate)
  const end = closeOnOrBefore(series, toDate)
  if (start === null || end === null || start === 0) return null
  return end / start - 1
}

/** fromDate 다음 날부터 toDate까지의 일간 등락률 */
export function dailyChanges(series: ClosePoint[], fromDate: string, toDate: string): Map<string, number> {
  const changes = new Map<string, number>()
  for (let i = 1; i < series.length; i += 1) {
    const { date, close } = series[i]
    if (date <= fromDate) continue
    if (date > toDate) break
    const previous = series[i - 1].close
    if (previous !== 0) changes.set(date, close / previous - 1)
  }
  return changes
}

export interface CycleMarketInput {
  market: MarketKind
  peakDate: string
  troughDate: string
  /** 종목 자체 통화 종가 */
  assetCloses: ClosePoint[]
  /** 원/달러 환율. 원화 자산이면 빈 배열 */
  fxRates: ClosePoint[]
  benchmarks: { definition: BenchmarkDefinition; closes: ClosePoint[] }[]
}

export function buildCycleMarketContext(input: CycleMarketInput): CycleMarketContext {
  const { peakDate, troughDate } = input
  const isKrwAsset = input.market === 'KR_STOCK'

  const benchmarks = input.benchmarks.map(({ definition, closes }) => ({
    id: definition.id,
    label: definition.label,
    change: closes.length > 0 ? periodChange(closes, peakDate, troughDate) : null,
  }))

  const primary = input.benchmarks[0]
  const primaryDaily = primary ? dailyChanges(primary.closes, peakDate, troughDate) : new Map<string, number>()

  const sharpDropDays = [...dailyChanges(input.assetCloses, peakDate, troughDate)]
    .filter(([, change]) => change < 0)
    .sort((a, b) => a[1] - b[1])
    .slice(0, SHARP_DROP_DAY_COUNT)
    .map(([date, change]) => ({ date, change, benchmarkChange: primaryDaily.get(date) ?? null }))

  return {
    assetChange: periodChange(input.assetCloses, peakDate, troughDate),
    assetCurrency: isKrwAsset ? 'KRW' : 'USD',
    fxChange: isKrwAsset ? null : periodChange(input.fxRates, peakDate, troughDate),
    benchmarks,
    primaryBenchmarkLabel: primary?.definition.label ?? null,
    sharpDropDays,
  }
}

export interface MarketComparisonSentences {
  /** 예: "같은 기간 S&P 500 -19.5%, 이 종목(달러 기준) -63.8%로 시장보다 44.3%p 더 떨어졌습니다." */
  benchmark: string | null
  /** 미국 자산의 환율 효과. 원화 자산이거나 환율 변동이 거의 없으면 null */
  fx: string | null
}

// 0.5%p 미만 차이는 "비슷하게"로 본다.
const SIMILAR_THRESHOLD = 0.005

function percentText(value: number): string {
  const percent = value * 100
  return `${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`
}

/** 계산된 비교 수치를 해석 없이 읽기 쉬운 문장으로 옮긴다. */
export function describeMarketComparison(context: CycleMarketContext): MarketComparisonSentences {
  const primary = context.benchmarks.find((b) => b.change !== null)
  let benchmark: string | null = null

  if (primary && primary.change !== null && context.assetChange !== null) {
    const others = context.benchmarks
      .filter((b) => b.id !== primary.id && b.change !== null)
      .map((b) => `${b.label} ${percentText(b.change ?? 0)}`)
    const marketText = [`${primary.label} ${percentText(primary.change)}`, ...others].join(' · ')
    const assetLabel = context.assetCurrency === 'USD' ? '이 종목(달러 기준)' : '이 종목'
    const gapPoints = Math.abs(context.assetChange - primary.change) * 100
    const gapText =
      gapPoints < SIMILAR_THRESHOLD * 100
        ? `${primary.label}만큼 움직였습니다.`
        : context.assetChange < primary.change
          ? `${primary.label}보다 ${gapPoints.toFixed(1)}%p 더 떨어졌습니다.`
          : `${primary.label}보다 ${gapPoints.toFixed(1)}%p 덜 떨어졌습니다.`
    benchmark = `같은 기간 ${marketText}, ${assetLabel} ${percentText(context.assetChange)}로 ${gapText}`
  }

  let fx: string | null = null
  if (context.fxChange !== null && Math.abs(context.fxChange) >= SIMILAR_THRESHOLD) {
    fx =
      context.fxChange > 0
        ? `원/달러 환율이 ${percentText(context.fxChange)} 올라 원화 기준 손실은 달러 기준보다 작았습니다.`
        : `원/달러 환율이 ${percentText(context.fxChange)} 내려 원화 기준 손실이 달러 기준보다 커졌습니다.`
  }

  return { benchmark, fx }
}
