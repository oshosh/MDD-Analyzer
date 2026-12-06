import { z } from 'zod'
import { generateGroundedJson, type GeminiErrorKind, type GroundingResult, type GroundingSource } from './geminiClient'
import type { CycleMarketContext } from './marketContext'

export interface DrawdownCycleQuery {
  symbol: string
  symbolName?: string
  peakDate: string
  troughDate: string
  drawdown: number
  isCurrent: boolean
}

export interface GeminiAccess {
  apiKey: string
  model: string
}

/** 모델이 쓴 문장과, Google 검색 근거가 확인된 출처 번호(1부터) */
export interface SourcedText {
  text: string
  sourceNumbers: number[]
}

export interface KeyDateEvent extends SourcedText {
  date: string
}

export type AiCycleAnalysisResult =
  | {
      kind: 'ai'
      model: string
      headline: SourcedText
      companyFactors: SourcedText[]
      marketFactors: SourcedText[]
      keyDates: KeyDateEvent[]
      sources: GroundingSource[]
      webSearchQueries: string[]
      searchSuggestionsHtml: string | null
      prompt: string
      rawResponse: string
    }
  | {
      kind: 'ai-error'
      model: string
      errorKind: GeminiErrorKind | 'invalid-format'
      message: string
      /** Google 오류 원문 */
      detail: string | null
      prompt: string
      rawResponse: string | null
    }

const cycleSummarySchema = z.object({
  headline: z.string().min(1),
  companyFactors: z.array(z.string()),
  marketFactors: z.array(z.string()),
  keyDates: z.array(z.object({ date: z.string(), event: z.string() })),
})

type CycleSummary = z.infer<typeof cycleSummarySchema>

const CYCLE_SUMMARY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    headline: { type: 'STRING' },
    companyFactors: { type: 'ARRAY', items: { type: 'STRING' } },
    marketFactors: { type: 'ARRAY', items: { type: 'STRING' } },
    keyDates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { date: { type: 'STRING' }, event: { type: 'STRING' } },
        required: ['date', 'event'],
      },
    },
  },
  required: ['headline', 'companyFactors', 'marketFactors', 'keyDates'],
}

function formatPercent(value: number | null): string {
  if (value === null) return '자료 없음'
  const percent = value * 100
  return `${percent > 0 ? '+' : ''}${percent.toFixed(1)}%`
}

function describeMarketContext(context: CycleMarketContext | null): string {
  if (!context) return '비교 시세를 받지 못했습니다.'
  const lines: string[] = []
  const currencyLabel = context.assetCurrency === 'USD' ? '달러' : '원화'
  lines.push(`- 종목 등락률(${currencyLabel} 기준): ${formatPercent(context.assetChange)}`)
  if (context.fxChange !== null) lines.push(`- 원/달러 환율 변동: ${formatPercent(context.fxChange)}`)
  for (const benchmark of context.benchmarks) {
    lines.push(`- 같은 기간 ${benchmark.label}: ${formatPercent(benchmark.change)}`)
  }
  if (context.sharpDropDays.length > 0) {
    const benchmarkLabel = context.primaryBenchmarkLabel ?? '지수'
    lines.push('- 하락이 가장 컸던 날:')
    for (const day of context.sharpDropDays) {
      lines.push(`  - ${day.date}: 종목 ${formatPercent(day.change)}, 같은 날 ${benchmarkLabel} ${formatPercent(day.benchmarkChange)}`)
    }
  }
  return lines.join('\n')
}

export function buildCycleSummaryPrompt(query: DrawdownCycleQuery, context: CycleMarketContext | null): string {
  const name = query.symbolName?.trim() || query.symbol
  const dropPercent = Math.abs(query.drawdown * 100).toFixed(1)
  const troughLabel = query.isCurrent ? `${query.troughDate}(현재까지 최저점, 하락 진행 중)` : `${query.troughDate} 저점`

  return `Google 검색으로 아래 하락 구간에 실제로 있었던 일을 확인해 정리하세요.

종목: ${name} (${query.symbol})
구간: ${query.peakDate} 고점 ~ ${troughLabel}
고점 대비 하락률(원화 기준): -${dropPercent}%

[계산된 시장 비교]
${describeMarketContext(context)}

[작성 규칙]
1. 검색으로 확인한 사실만 쓰고, 사건에는 시기(연·월 또는 날짜)를 밝히세요.
2. companyFactors: 이 종목(ETF면 추종 지수와 상품 구조, 기업이면 실적·공시·사업 이슈)에 고유한 요인. 확인한 것이 없으면 빈 배열.
3. marketFactors: 같은 시기 금리·경기·환율·업종 등 시장 전반의 상황. 위 시장 비교 수치와 맞는지 확인하세요.
4. keyDates: 위 "하락이 가장 컸던 날" 중 원인을 확인한 날만, 그날의 사건과 함께. 확인하지 못한 날은 넣지 마세요.
5. headline: 이 구간 하락의 주된 배경을 한국어 한 문장(60자 이내)으로.
6. 각 항목은 한국어 한 문장. 투자 의견, 전망, 매수·매도 판단은 쓰지 마세요.
7. 아래 JSON 형식으로만 답하세요.
{"headline": "...", "companyFactors": ["..."], "marketFactors": ["..."], "keyDates": [{"date": "YYYY-MM-DD", "event": "..."}]}`
}

/** 코드 블록이나 앞뒤 설명이 붙어 와도 JSON 객체 부분만 읽는다. */
export function parseCycleSummary(rawText: string): CycleSummary | null {
  const start = rawText.indexOf('{')
  const end = rawText.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed = cycleSummarySchema.safeParse(JSON.parse(rawText.slice(start, end + 1)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const MIN_SUPPORT_TEXT_LENGTH = 6

function normalizeForMatch(text: string): string {
  return text.replace(/\\[nt"]/g, '').replace(/[\s"'“”‘’]/g, '')
}

/** 그라운딩 근거 구간이 이 문장에 들어 있으면 그 출처 번호를 붙인다. 문장 내용은 바꾸지 않는다. */
export function attachSources(text: string, grounding: GroundingResult): SourcedText {
  const target = normalizeForMatch(text)
  const numbers = new Set<number>()
  for (const support of grounding.supports) {
    const segment = normalizeForMatch(support.text)
    if (segment.length < MIN_SUPPORT_TEXT_LENGTH) continue
    if (target.includes(segment) || (target.length >= MIN_SUPPORT_TEXT_LENGTH && segment.includes(target))) {
      for (const index of support.sourceIndices) numbers.add(index + 1)
    }
  }
  return { text, sourceNumbers: [...numbers].sort((a, b) => a - b) }
}

/**
 * 사용자 Gemini 키로 Google 검색 그라운딩 요약을 만든다.
 * 실패하면 실패 사유를 그대로 돌려준다(대체 문장을 만들지 않는다).
 */
export async function analyzeDrawdownCycle(
  query: DrawdownCycleQuery,
  context: CycleMarketContext | null,
  gemini: GeminiAccess
): Promise<AiCycleAnalysisResult> {
  const prompt = buildCycleSummaryPrompt(query, context)
  const result = await generateGroundedJson({
    apiKey: gemini.apiKey,
    model: gemini.model,
    prompt,
    responseSchema: CYCLE_SUMMARY_RESPONSE_SCHEMA,
  })

  if (!result.ok) {
    return {
      kind: 'ai-error',
      model: gemini.model,
      errorKind: result.error.kind,
      message: result.error.message,
      detail: result.error.detail ?? null,
      prompt,
      rawResponse: null,
    }
  }

  const { text, grounding } = result.value
  const summary = parseCycleSummary(text)
  if (!summary) {
    return {
      kind: 'ai-error',
      model: gemini.model,
      errorKind: 'invalid-format',
      message: 'Gemini 응답이 요청한 JSON 형식이 아닙니다.',
      detail: null,
      prompt,
      rawResponse: text,
    }
  }

  return {
    kind: 'ai',
    model: gemini.model,
    headline: attachSources(summary.headline, grounding),
    companyFactors: summary.companyFactors.map((item) => attachSources(item, grounding)),
    marketFactors: summary.marketFactors.map((item) => attachSources(item, grounding)),
    keyDates: summary.keyDates.map((item) => ({ date: item.date, ...attachSources(item.event, grounding) })),
    sources: grounding.sources,
    webSearchQueries: grounding.webSearchQueries,
    searchSuggestionsHtml: grounding.searchSuggestionsHtml,
    prompt,
    rawResponse: text,
  }
}
