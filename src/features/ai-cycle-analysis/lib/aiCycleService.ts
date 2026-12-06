import { z } from 'zod'
import { fetchNewsForPeriod, type PeriodNewsArticle } from './periodNewsFetcher'
import { generateGeminiJson } from './geminiClient'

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

/** 근거 종류: 수집 기사 / 모델의 일반 지식 / 근거 부족 */
export type CycleSummaryBasis = 'articles' | 'general-knowledge' | 'insufficient'

export type AiCycleAnalysisResult =
  | { kind: 'news-only'; sources: PeriodNewsArticle[] }
  | {
      kind: 'ai'
      model: string
      headline: string
      summary: string
      basis: CycleSummaryBasis
      usedArticleNumbers: number[]
      sources: PeriodNewsArticle[]
      prompt: string
      rawResponse: string
    }
  | {
      kind: 'ai-error'
      model: string
      message: string
      sources: PeriodNewsArticle[]
      prompt: string
      rawResponse: string | null
    }

const BASIS_VALUES = ['articles', 'general-knowledge', 'insufficient'] as const

const cycleSummarySchema = z.object({
  headline: z.string().min(1),
  summary: z.string().min(1),
  basis: z.enum(BASIS_VALUES),
  usedArticleNumbers: z.array(z.number().int()),
})

const CYCLE_SUMMARY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    headline: { type: 'STRING' },
    summary: { type: 'STRING' },
    basis: { type: 'STRING', enum: [...BASIS_VALUES] },
    usedArticleNumbers: { type: 'ARRAY', items: { type: 'INTEGER' } },
  },
  required: ['headline', 'summary', 'basis', 'usedArticleNumbers'],
}

export function buildCycleSummaryPrompt(query: DrawdownCycleQuery, articles: PeriodNewsArticle[]): string {
  const name = query.symbolName?.trim() || query.symbol
  const dropPercent = Math.abs(query.drawdown * 100).toFixed(1)
  const troughLabel = query.isCurrent ? `${query.troughDate} 현재까지 최저점(하락 진행 중)` : `${query.troughDate} 저점`

  const articleLines =
    articles.length > 0
      ? articles
          .map((a, i) => {
            const meta = [a.sourceName, a.pubYear].filter((v) => v !== null && v !== '').join(', ')
            return `[${i + 1}] ${a.title}${meta ? ` (${meta})` : ''}`
          })
          .join('\n')
      : '수집된 기사 없음'

  return `다음 가격 하락 구간에 실제로 있었던 사건을 근거와 함께 요약하세요.

종목: ${name} (${query.symbol})
구간: ${query.peakDate} 고점 ~ ${troughLabel}
고점 대비 하락률: -${dropPercent}%

[수집 기사] Google 뉴스 검색 결과이며, 이 종목과 무관한 기사가 섞여 있을 수 있습니다.
${articleLines}

[작성 규칙]
1. 이 종목과 직접 관련된 기사만 근거로 쓰고, 이름이나 약어만 같은 무관한 기사는 무시하세요.
2. 기사로 확인되지 않는 내용은 이 기간에 널리 알려진 사실일 때만 쓰고, 그 경우 basis를 "general-knowledge"로 하세요.
3. 확인할 수 있는 사건이 없으면 지어내지 말고 basis를 "insufficient"로 하고 summary에 그렇다고 쓰세요.
4. 투자 의견, 전망, 매수·매도 판단은 쓰지 마세요.
5. ETF·지수 상품이면 개별 기업이 아니라 추종 지수와 시장 상황을 기준으로 설명하세요.
6. headline은 한국어 한 문장(60자 이내), summary는 한국어 2~3문장으로 쓰세요.
7. usedArticleNumbers에는 실제로 근거로 쓴 기사 번호만 넣으세요. 없으면 빈 배열입니다.`
}

function parseCycleSummary(rawText: string): z.infer<typeof cycleSummarySchema> | null {
  try {
    const parsed = cycleSummarySchema.safeParse(JSON.parse(rawText))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * 하락 구간의 관련 뉴스를 모으고, 사용자가 Gemini 키를 넣었으면 Gemini로 요약한다.
 * Gemini 호출이 실패하면 실패 사유를 그대로 돌려준다(대체 문장을 만들지 않는다).
 */
export async function analyzeDrawdownCycle(
  query: DrawdownCycleQuery,
  gemini: GeminiAccess | null
): Promise<AiCycleAnalysisResult> {
  const sources = await fetchNewsForPeriod(query.symbol, query.peakDate, query.troughDate, query.symbolName)

  if (!gemini) return { kind: 'news-only', sources }

  const prompt = buildCycleSummaryPrompt(query, sources)
  const result = await generateGeminiJson({
    apiKey: gemini.apiKey,
    model: gemini.model,
    prompt,
    responseSchema: CYCLE_SUMMARY_RESPONSE_SCHEMA,
  })

  if (!result.ok) {
    return { kind: 'ai-error', model: gemini.model, message: result.error.message, sources, prompt, rawResponse: null }
  }

  const summary = parseCycleSummary(result.value)
  if (!summary) {
    return {
      kind: 'ai-error',
      model: gemini.model,
      message: 'Gemini 응답이 요청한 JSON 형식이 아닙니다.',
      sources,
      prompt,
      rawResponse: result.value,
    }
  }

  return {
    kind: 'ai',
    model: gemini.model,
    headline: summary.headline,
    summary: summary.summary,
    basis: summary.basis,
    // 존재하지 않는 기사 번호는 버린다.
    usedArticleNumbers: summary.usedArticleNumbers.filter((n) => n >= 1 && n <= sources.length),
    sources,
    prompt,
    rawResponse: result.value,
  }
}
