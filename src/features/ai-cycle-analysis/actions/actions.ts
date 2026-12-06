'use server'

import { z } from 'zod'
import type { AiCycleAnalysisResult } from '../lib/aiCycleService'
import type { GeminiModelOption, GeminiResult } from '../lib/geminiClient'

export interface GeminiModelList {
  models: GeminiModelOption[]
  defaultModelId: string | null
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/)
const apiKeySchema = z.string().trim().min(1).max(200)

const analysisInputSchema = z.object({
  symbol: z.string().trim().min(1).max(40),
  symbolName: z.string().trim().max(100).optional(),
  peakDate: isoDate,
  troughDate: isoDate,
  drawdown: z.number().min(-1).max(0),
  isCurrent: z.boolean(),
  gemini: z.object({ apiKey: apiKeySchema, model: z.string().trim().min(1).max(100) }).nullable(),
})

export type AiCycleAnalysisInput = z.infer<typeof analysisInputSchema>

export async function getAiCycleAnalysisAction(input: AiCycleAnalysisInput): Promise<AiCycleAnalysisResult> {
  const { gemini, ...query } = analysisInputSchema.parse(input)
  const { analyzeDrawdownCycle } = await import('../lib/aiCycleService')
  return analyzeDrawdownCycle(query, gemini)
}

export async function listGeminiModelsAction(apiKey: string): Promise<GeminiResult<GeminiModelList>> {
  const parsedKey = apiKeySchema.safeParse(apiKey)
  if (!parsedKey.success) {
    return { ok: false, error: { kind: 'invalid-key', message: 'Gemini API 키를 입력하세요.' } }
  }
  const { listGeminiModels, pickDefaultModel } = await import('../lib/geminiClient')
  const result = await listGeminiModels(parsedKey.data)
  if (!result.ok) return result
  return { ok: true, value: { models: result.value, defaultModelId: pickDefaultModel(result.value) } }
}
