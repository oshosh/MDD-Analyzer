'use server'

import { z } from 'zod'
import type { AiCycleAnalysisResult } from '../lib/aiCycleService'
import type { GeminiResult } from '../lib/geminiClient'
import type { CycleMarketContext } from '../lib/marketContext'

export interface GeminiModelList {
  /** Google 검색 원인 분석에 시도할 모델 순서 */
  searchModelIds: string[]
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/)
const symbolSchema = z.string().trim().min(1).max(40)
const apiKeySchema = z.string().trim().min(1).max(200)
const MAX_CYCLES = 30
const MAX_MODELS = 20

const cyclePeriodSchema = z.object({ peakDate: isoDate, troughDate: isoDate })

const marketContextsInputSchema = z.object({
  symbol: symbolSchema,
  periods: z.array(cyclePeriodSchema).max(MAX_CYCLES),
})

const ratio = z.number().finite().nullable()

// 클라이언트가 받아 둔 비교 수치를 프롬프트에 다시 쓰므로 형태를 검증한다.
const marketContextSchema = z.object({
  assetChange: ratio,
  assetCurrency: z.enum(['USD', 'KRW']),
  fxChange: ratio,
  benchmarks: z
    .array(
      z.object({
        id: z.enum(['sp500', 'nasdaq100', 'kospi', 'kosdaq']),
        label: z.string().max(40),
        change: ratio,
      })
    )
    .max(4),
  primaryBenchmarkLabel: z.string().max(40).nullable(),
  sharpDropDays: z
    .array(z.object({ date: isoDate, change: z.number().finite(), benchmarkChange: ratio }))
    .max(5),
}) satisfies z.ZodType<CycleMarketContext>

const analysisInputSchema = z.object({
  symbol: symbolSchema,
  symbolName: z.string().trim().max(100).optional(),
  peakDate: isoDate,
  troughDate: isoDate,
  drawdown: z.number().min(-1).max(0),
  isCurrent: z.boolean(),
  marketContext: marketContextSchema.nullable(),
  gemini: z.object({
    apiKey: apiKeySchema,
    models: z.array(z.string().trim().min(1).max(100)).min(1).max(MAX_MODELS),
  }),
})

export type MarketContextsInput = z.infer<typeof marketContextsInputSchema>
export type AiCycleAnalysisInput = z.infer<typeof analysisInputSchema>

/** 구간별 기준 지수·환율 비교 수치 (AI 없음) */
export async function getCycleMarketContextsAction(
  input: MarketContextsInput
): Promise<Record<string, CycleMarketContext>> {
  const { symbol, periods } = marketContextsInputSchema.parse(input)
  const { loadCycleMarketContexts } = await import('../lib/marketContextLoader')
  return loadCycleMarketContexts(symbol, periods)
}

export async function getAiCycleAnalysisAction(input: AiCycleAnalysisInput): Promise<AiCycleAnalysisResult> {
  const { gemini, marketContext, ...query } = analysisInputSchema.parse(input)
  const { analyzeDrawdownCycle } = await import('../lib/aiCycleService')
  return analyzeDrawdownCycle(query, marketContext, gemini)
}

export async function listGeminiModelsAction(apiKey: string): Promise<GeminiResult<GeminiModelList>> {
  const parsedKey = apiKeySchema.safeParse(apiKey)
  if (!parsedKey.success) {
    return { ok: false, error: { kind: 'invalid-key', message: 'Gemini API 키를 입력하세요.' } }
  }
  const { listGeminiModels, rankSearchModels } = await import('../lib/geminiClient')
  const result = await listGeminiModels(parsedKey.data)
  if (!result.ok) return result
  const searchModelIds = rankSearchModels(result.value)
  if (searchModelIds.length === 0) {
    return {
      ok: false,
      error: { kind: 'model-not-found', message: '이 키로 Google 검색을 쓸 수 있는 Gemini Flash 모델이 없습니다.' },
    }
  }
  return { ok: true, value: { searchModelIds } }
}
