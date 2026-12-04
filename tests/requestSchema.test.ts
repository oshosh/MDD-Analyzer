import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FxQuerySchema,
  PricesQuerySchema,
  RawQuerySchema,
} from '../src/server/services/requestSchema'
import { MddQueryInputSchema } from '../src/features/mdd-analysis/schemas/schemas'

afterEach(() => {
  vi.useRealTimers()
})

describe('request schema date defaults', () => {
  it('uses the current date at parse time, not the date the module was loaded', () => {
    vi.useFakeTimers()

    vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'))
    expect(RawQuerySchema.parse({ symbol: 'SPY' }).to).toBe('2026-12-04')

    // 장기 실행 서버에서 날짜가 바뀐 뒤에도 기본 종료일이 따라가야 한다.
    vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'))
    expect(RawQuerySchema.parse({ symbol: 'SPY' }).to).toBe('2026-12-10')
    expect(PricesQuerySchema.parse({ symbol: 'SPY' }).to).toBe('2026-12-10')
    expect(FxQuerySchema.parse({}).to).toBe('2026-12-10')
    expect(MddQueryInputSchema.parse({}).to).toBe('2026-12-10')
  })

  it('keeps an explicit to date and the fixed from default', () => {
    const parsed = RawQuerySchema.parse({ symbol: 'SPY', to: '2024-01-31' })
    expect(parsed.to).toBe('2024-01-31')
    expect(parsed.from).toBe('2010-01-01')
  })
})
