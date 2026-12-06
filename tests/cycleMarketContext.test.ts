import { describe, expect, it, vi } from 'vitest'
import {
  benchmarksFor,
  buildCycleMarketContext,
  closeOnOrBefore,
  dailyChanges,
  describeMarketComparison,
  periodChange,
  type ClosePoint,
  type CycleMarketContext,
} from '@features/ai-cycle-analysis/lib/marketContext'

const { getPricesMock, getFxMock } = vi.hoisted(() => ({
  getPricesMock: vi.fn(),
  getFxMock: vi.fn(),
}))

vi.mock('@/server/services/marketData', () => ({
  getPrices: getPricesMock,
  getFx: getFxMock,
  inferAssetFromSymbol: (symbol: string) => (/^\d{6}/.test(symbol) ? 'KR_STOCK' : 'US_STOCK'),
}))

const { loadCycleMarketContexts } = await import('@features/ai-cycle-analysis/lib/marketContextLoader')

// 2024-01-05(금) 고점, 01-06·07은 주말
const ASSET: ClosePoint[] = [
  { date: '2024-01-04', close: 100 },
  { date: '2024-01-05', close: 100 },
  { date: '2024-01-08', close: 90 },
  { date: '2024-01-09', close: 81 },
  { date: '2024-01-10', close: 85.05 },
  { date: '2024-01-11', close: 68.04 },
]
const INDEX: ClosePoint[] = [
  { date: '2024-01-05', close: 1000 },
  { date: '2024-01-08', close: 990 },
  { date: '2024-01-10', close: 980 },
  { date: '2024-01-11', close: 950 },
]
const FX: ClosePoint[] = [
  { date: '2024-01-05', close: 1300 },
  { date: '2024-01-11', close: 1365 },
]

describe('closeOnOrBefore / periodChange', () => {
  it('uses the last close on or before a holiday', () => {
    expect(closeOnOrBefore(ASSET, '2024-01-07')).toBe(100)
    expect(closeOnOrBefore(ASSET, '2024-01-03')).toBeNull()
  })

  it('computes the peak-to-trough change', () => {
    expect(periodChange(ASSET, '2024-01-05', '2024-01-11')).toBeCloseTo(-0.3196, 10)
    expect(periodChange(ASSET, '2023-12-01', '2024-01-11')).toBeNull()
  })

  it('lists daily changes after the peak up to the trough', () => {
    const changes = dailyChanges(ASSET, '2024-01-05', '2024-01-10')
    expect([...changes.keys()]).toEqual(['2024-01-08', '2024-01-09', '2024-01-10'])
    expect(changes.get('2024-01-08')).toBeCloseTo(-0.1, 10)
  })
})

describe('buildCycleMarketContext', () => {
  it('separates USD change and FX for a US asset and pairs drop days with the index', () => {
    const context = buildCycleMarketContext({
      market: 'US_STOCK',
      peakDate: '2024-01-05',
      troughDate: '2024-01-11',
      assetCloses: ASSET,
      fxRates: FX,
      benchmarks: [{ definition: benchmarksFor('US_STOCK', 'QLD')[0], closes: INDEX }],
    })

    expect(context.assetCurrency).toBe('USD')
    expect(context.assetChange).toBeCloseTo(-0.3196, 10)
    expect(context.fxChange).toBeCloseTo(0.05, 10)
    expect(context.benchmarks).toEqual([{ id: 'sp500', label: 'S&P 500', change: expect.closeTo(-0.05, 10) }])
    expect(context.primaryBenchmarkLabel).toBe('S&P 500')
    // 가장 큰 하락: 01-11 -20%, 01-08 -10%, 01-09 -10% (지수는 01-09 시세가 없어 null)
    expect(context.sharpDropDays.map((d) => d.date)).toEqual(['2024-01-11', '2024-01-08', '2024-01-09'])
    expect(context.sharpDropDays[0].benchmarkChange).toBeCloseTo(950 / 980 - 1, 10)
    expect(context.sharpDropDays[2].benchmarkChange).toBeNull()
  })

  it('has no FX for a KRW asset and picks KOSDAQ for .KQ symbols', () => {
    const context = buildCycleMarketContext({
      market: 'KR_STOCK',
      peakDate: '2024-01-05',
      troughDate: '2024-01-11',
      assetCloses: ASSET,
      fxRates: [],
      benchmarks: [],
    })
    expect(context.assetCurrency).toBe('KRW')
    expect(context.fxChange).toBeNull()
    expect(benchmarksFor('KR_STOCK', '035720.KQ').map((b) => b.label)).toEqual(['코스닥'])
    expect(benchmarksFor('KR_STOCK', '005930').map((b) => b.label)).toEqual(['코스피'])
    expect(benchmarksFor('GOLD', 'GC=F')).toEqual([])
  })
})

describe('describeMarketComparison', () => {
  function usContext(overrides: Partial<CycleMarketContext> = {}): CycleMarketContext {
    return {
      assetChange: -0.638,
      assetCurrency: 'USD',
      fxChange: 0.076,
      benchmarks: [
        { id: 'sp500', label: 'S&P 500', change: -0.195 },
        { id: 'nasdaq100', label: '나스닥 100', change: -0.356 },
      ],
      primaryBenchmarkLabel: 'S&P 500',
      sharpDropDays: [],
      ...overrides,
    }
  }

  it('compares a US asset with the primary index and explains the FX effect', () => {
    expect(describeMarketComparison(usContext())).toEqual({
      benchmark:
        '같은 기간 S&P 500 -19.5% · 나스닥 100 -35.6%, 이 종목(달러 기준) -63.8%로 S&P 500보다 44.3%p 더 떨어졌습니다.',
      fx: '원/달러 환율이 +7.6% 올라 원화 기준 손실은 달러 기준보다 작았습니다.',
    })
  })

  it('says the asset fell less than the index and the won strengthened', () => {
    const sentences = describeMarketComparison(usContext({ assetChange: -0.1, fxChange: -0.03 }))
    expect(sentences.benchmark).toBe(
      '같은 기간 S&P 500 -19.5% · 나스닥 100 -35.6%, 이 종목(달러 기준) -10.0%로 S&P 500보다 9.5%p 덜 떨어졌습니다.',
    )
    expect(sentences.fx).toBe('원/달러 환율이 -3.0% 내려 원화 기준 손실이 달러 기준보다 커졌습니다.')
  })

  it('treats a gap under 0.5%p as moving with the index and skips tiny FX moves', () => {
    const sentences = describeMarketComparison(usContext({ assetChange: -0.198, fxChange: 0.004 }))
    expect(sentences.benchmark?.endsWith('-19.8%로 S&P 500만큼 움직였습니다.')).toBe(true)
    expect(sentences.fx).toBeNull()
  })

  it('falls back to the next index with data and labels a KRW asset without currency', () => {
    const sentences = describeMarketComparison({
      assetChange: -0.5,
      assetCurrency: 'KRW',
      fxChange: null,
      benchmarks: [{ id: 'kospi', label: '코스피', change: -0.3 }],
      primaryBenchmarkLabel: '코스피',
      sharpDropDays: [],
    })
    expect(sentences).toEqual({
      benchmark: '같은 기간 코스피 -30.0%, 이 종목 -50.0%로 코스피보다 20.0%p 더 떨어졌습니다.',
      fx: null,
    })

    const missingFirst = describeMarketComparison(
      usContext({
        benchmarks: [
          { id: 'sp500', label: 'S&P 500', change: null },
          { id: 'nasdaq100', label: '나스닥 100', change: -0.356 },
        ],
      }),
    )
    expect(missingFirst.benchmark?.startsWith('같은 기간 나스닥 100 -35.6%, ')).toBe(true)
  })

  it('returns no benchmark sentence without index or asset data', () => {
    expect(describeMarketComparison(usContext({ benchmarks: [] })).benchmark).toBeNull()
    expect(describeMarketComparison(usContext({ assetChange: null })).benchmark).toBeNull()
  })
})

describe('loadCycleMarketContexts', () => {
  it('fetches each series once for all cycles and keeps going when an index fails', async () => {
    getPricesMock.mockImplementation(async ({ symbol }: { symbol: string }) => {
      if (symbol === '^NDX') throw new Error('Not Found')
      return { rows: (symbol === 'QLD' ? ASSET : INDEX).map((p) => ({ ...p, open: 0, high: 0, low: 0, volume: 0 })), source: 'YAHOO' }
    })
    getFxMock.mockResolvedValue({ rows: FX.map((p) => ({ date: p.date, rate: p.close })), source: 'YAHOO' })

    const contexts = await loadCycleMarketContexts('QLD', [
      { peakDate: '2024-01-05', troughDate: '2024-01-09' },
      { peakDate: '2024-01-05', troughDate: '2024-01-11' },
    ])

    expect(getPricesMock).toHaveBeenCalledTimes(3) // QLD, ^GSPC, ^NDX
    expect(getFxMock).toHaveBeenCalledTimes(1)
    expect(getPricesMock).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'QLD', from: '2023-12-26', to: '2024-01-12' }))
    expect(Object.keys(contexts)).toEqual(['2024-01-05-2024-01-09', '2024-01-05-2024-01-11'])
    expect(contexts['2024-01-05-2024-01-11'].benchmarks).toEqual([
      { id: 'sp500', label: 'S&P 500', change: expect.closeTo(-0.05, 10) },
      { id: 'nasdaq100', label: '나스닥 100', change: null },
    ])
  })
})
