import { z } from 'zod'
import {
  generateGroundedJson,
  groundingQuotaGroup,
  type GeminiError,
  type GeminiErrorKind,
  type GroundedGeneration,
  type GroundingResult,
  type GroundingSource,
} from './geminiClient'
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
  /** 시도할 모델 순서 (rankSearchModels 결과, 마지막으로 성공한 모델이 맨 앞) */
  models: string[]
}

/** 'search': Google 검색 근거로 작성, 'model-knowledge': 검색 없이 모델이 아는 내용으로 작성(출처 없음) */
export type AnalysisBasis = 'search' | 'model-knowledge'

// 모델을 바꿔 가며 시도하는 최대 횟수. 429·404는 바로 돌아오지만 응답 대기가 길어지지 않게 묶어 둔다.
const MAX_SEARCH_ATTEMPTS = 3
const MAX_KNOWLEDGE_ATTEMPTS = 3

const GEMINI_QUOTA_EXHAUSTED_MESSAGE =
  '이 키의 오늘 Gemini 무료 사용량을 다 썼습니다. 내일 다시 시도하거나 AI Studio에서 결제를 설정하세요.'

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
      basis: AnalysisBasis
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

const PROMPT_BY_BASIS: Record<AnalysisBasis, { intro: string; factRule: string; dateRule: string }> = {
  search: {
    intro: 'Google 검색으로 아래 하락 구간에 실제로 있었던 일을 확인해 정리하세요.',
    factRule: '검색으로 확인한 사실만 쓰고, 사건에는 시기(연·월 또는 날짜)를 밝히세요.',
    dateRule: '원인을 확인한 날만',
  },
  'model-knowledge': {
    intro: '검색 도구 없이, 이미 알고 있는 사실로 아래 하락 구간의 배경을 정리하세요.',
    factRule:
      '확실히 알고 있는 사실만 쓰고, 사건에는 시기(연·월 또는 날짜)를 밝히세요. 기억이 불확실하거나 학습 시점 이후의 일이면 쓰지 말고 빈 배열로 두세요. 추측하지 마세요.',
    dateRule: '원인을 확실히 아는 날만',
  },
}

export function buildCycleSummaryPrompt(
  query: DrawdownCycleQuery,
  context: CycleMarketContext | null,
  basis: AnalysisBasis = 'search'
): string {
  const name = query.symbolName?.trim() || query.symbol
  const dropPercent = Math.abs(query.drawdown * 100).toFixed(1)
  const troughLabel = query.isCurrent ? `${query.troughDate}(현재까지 최저점, 하락 진행 중)` : `${query.troughDate} 저점`
  const rules = PROMPT_BY_BASIS[basis]

  return `${rules.intro}

종목: ${name} (${query.symbol})
구간: ${query.peakDate} 고점 ~ ${troughLabel}
고점 대비 하락률(원화 기준): -${dropPercent}%

[계산된 시장 비교]
${describeMarketContext(context)}

[작성 규칙]
1. ${rules.factRule}
2. companyFactors: 이 종목(ETF면 추종 지수와 상품 구조, 기업이면 실적·공시·사업 이슈)에 고유한 요인. 확인한 것이 없으면 빈 배열.
3. marketFactors: 같은 시기 금리·경기·환율·업종 등 시장 전반의 상황. 위 시장 비교 수치와 맞는지 확인하세요.
4. keyDates: 위 "하락이 가장 컸던 날" 중 ${rules.dateRule}, 그날의 사건과 함께. 확인하지 못한 날은 넣지 마세요.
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

type ModelAttempt =
  | { ok: true; model: string; value: GroundedGeneration }
  | { ok: false; model: string; error: GeminiError; log: string[]; unavailableModels: string[] }

// 다른 모델로 바꾸면 해결될 수 있는 오류: 모델 없음(404), 일시적 과부하(503 등), 응답 지연
const MODEL_SPECIFIC_ERRORS: ReadonlySet<GeminiErrorKind> = new Set(['model-not-found', 'server', 'timeout'])

interface AttemptPlan {
  apiKey: string
  models: string[]
  prompt: string
  useGoogleSearch: boolean
  maxAttempts: number
}

/**
 * 모델을 순서대로 시도한다. 한도 초과(429)면 같은 한도 묶음의 모델은 건너뛰고 다음 묶음으로 넘어가고,
 * 404·503·시간 초과면 다음 모델로 넘어간다. 키 오류·차단·분당 한도에서는 멈춘다.
 */
async function generateWithFallback(plan: AttemptPlan): Promise<ModelAttempt> {
  const exhaustedGroups = new Set<string>()
  const log: string[] = []
  const unavailableModels: string[] = []
  let lastFailure: { model: string; error: GeminiError } | null = null
  // 한도 초과가 한 번이라도 있었으면, 뒤이은 '모델 없음'·과부하보다 그쪽이 실제 원인이다.
  let quotaFailure: { model: string; error: GeminiError } | null = null
  const quotaGroup = (model: string) => (plan.useGoogleSearch ? groundingQuotaGroup(model) : model)

  for (const model of plan.models) {
    if (log.length >= plan.maxAttempts) break
    if (exhaustedGroups.has(quotaGroup(model))) continue

    const result = await generateGroundedJson({
      apiKey: plan.apiKey,
      model,
      prompt: plan.prompt,
      responseSchema: CYCLE_SUMMARY_RESPONSE_SCHEMA,
      useGoogleSearch: plan.useGoogleSearch,
    })
    if (result.ok) return { ok: true, model, value: result.value }

    const label = plan.useGoogleSearch ? model : `${model} (검색 없이)`
    log.push(`${label} → ${result.error.detail ?? result.error.message}`)
    lastFailure = { model, error: result.error }
    if (result.error.kind === 'quota') {
      if (result.error.isPerMinuteQuota) break
      quotaFailure = lastFailure
      exhaustedGroups.add(quotaGroup(model))
      continue
    }
    if (result.error.kind === 'model-not-found') unavailableModels.push(model)
    if (MODEL_SPECIFIC_ERRORS.has(result.error.kind)) continue
    break
  }

  if (!lastFailure) {
    return {
      ok: false,
      model: '',
      error: { kind: 'model-not-found', message: '이 키로 쓸 수 있는 Gemini Flash 모델이 없습니다.' },
      log,
      unavailableModels,
    }
  }
  const reported = MODEL_SPECIFIC_ERRORS.has(lastFailure.error.kind) && quotaFailure ? quotaFailure : lastFailure
  return { ok: false, model: reported.model, error: reported.error, log, unavailableModels }
}

/**
 * 검색 없는 답변은 무료 키가 쓰는 대체 경로라 Flash-Lite부터 시도한다.
 * 2026-12 무료 등급 기준 Flash-Lite는 하루 500회, Flash는 하루 20회이고, Flash는 과부하(503)·지연이 잦았다.
 */
function orderForKnowledgeAnswer(models: string[]): string[] {
  const isLite = (id: string) => id.endsWith('-lite')
  return [...models.filter(isLite), ...models.filter((id) => !isLite(id))]
}

/** 검색이 막힌 이유가 한도·모델 문제일 때만 검색 없는 답변으로 넘어간다 (키 오류·차단은 그대로 보여 준다). */
function canAnswerWithoutSearch(error: GeminiError): boolean {
  return (error.kind === 'quota' && !error.isPerMinuteQuota) || error.kind === 'model-not-found'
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
  let basis: AnalysisBasis = 'search'
  let prompt = buildCycleSummaryPrompt(query, context, basis)
  let attempt = await generateWithFallback({
    apiKey: gemini.apiKey,
    models: gemini.models,
    prompt,
    useGoogleSearch: true,
    maxAttempts: MAX_SEARCH_ATTEMPTS,
  })
  const searchLog = attempt.ok ? [] : attempt.log

  if (!attempt.ok && canAnswerWithoutSearch(attempt.error)) {
    // 검색 단계에서 404가 난 모델은 이 키에 닫혀 있으므로 다시 부르지 않는다.
    const closedModels = new Set(attempt.unavailableModels)
    const knowledgeModels = orderForKnowledgeAnswer(gemini.models.filter((model) => !closedModels.has(model)))
    basis = 'model-knowledge'
    prompt = buildCycleSummaryPrompt(query, context, basis)
    attempt = await generateWithFallback({
      apiKey: gemini.apiKey,
      models: knowledgeModels,
      prompt,
      useGoogleSearch: false,
      maxAttempts: MAX_KNOWLEDGE_ATTEMPTS,
    })
  }

  if (!attempt.ok) {
    const log = basis === 'search' ? attempt.log : [...searchLog, ...attempt.log]
    const isDailyQuota = attempt.error.kind === 'quota' && !attempt.error.isPerMinuteQuota
    return {
      kind: 'ai-error',
      model: attempt.model,
      errorKind: attempt.error.kind,
      message: isDailyQuota ? GEMINI_QUOTA_EXHAUSTED_MESSAGE : attempt.error.message,
      detail: log.length > 0 ? log.join('\n') : null,
      prompt,
      rawResponse: null,
    }
  }

  const { model } = attempt
  const { text, grounding } = attempt.value
  const summary = parseCycleSummary(text)
  if (!summary) {
    return {
      kind: 'ai-error',
      model,
      errorKind: 'invalid-format',
      message: 'Gemini 응답이 요청한 JSON 형식이 아닙니다.',
      detail: null,
      prompt,
      rawResponse: text,
    }
  }

  return {
    kind: 'ai',
    model,
    basis,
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
