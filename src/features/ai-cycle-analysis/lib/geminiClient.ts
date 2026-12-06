import { z } from 'zod'

/**
 * 사용자가 넣은 Gemini API 키로 Gemini API를 호출한다.
 * 키는 요청 헤더로만 보내고(URL에 넣지 않음) 저장하거나 로그에 남기지 않는다.
 */

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const LIST_MODELS_TIMEOUT_MS = 8_000
const GENERATE_TIMEOUT_MS = 30_000

// 텍스트 요약에 맞지 않는 특수 용도 모델
const NON_TEXT_MODEL_PATTERN = /(embedding|tts|image|audio|live|veo|imagen|aqa)/i
const UNSTABLE_MODEL_PATTERN = /(preview|exp|experimental)/i

export interface GeminiModelOption {
  id: string
  displayName: string
}

export type GeminiErrorKind =
  | 'invalid-key'
  | 'permission'
  | 'quota'
  | 'model-not-found'
  | 'blocked'
  | 'timeout'
  | 'bad-response'
  | 'server'
  | 'network'

export interface GeminiError {
  kind: GeminiErrorKind
  message: string
}

export type GeminiResult<T> = { ok: true; value: T } | { ok: false; error: GeminiError }

const listModelsResponseSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
        displayName: z.string().optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      })
    )
    .optional(),
})

const errorResponseSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
    status: z.string().optional(),
  }),
})

const generateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(z.object({ text: z.string().optional(), thought: z.boolean().optional() }))
              .optional(),
          })
          .optional(),
        finishReason: z.string().optional(),
      })
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
})

function apiKeyHeaders(apiKey: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

function failure<T>(kind: GeminiErrorKind, message: string): GeminiResult<T> {
  return { ok: false, error: { kind, message } }
}

async function readHttpError(response: Response): Promise<GeminiError> {
  let googleMessage = ''
  try {
    const parsed = errorResponseSchema.safeParse(await response.json())
    if (parsed.success) googleMessage = parsed.data.error.message ?? ''
  } catch {
    // 본문이 JSON이 아니면 상태 코드만으로 판단한다.
  }
  const detail = googleMessage ? ` (${response.status}: ${googleMessage})` : ` (${response.status})`

  if (response.status === 400 && /api key/i.test(googleMessage)) {
    return { kind: 'invalid-key', message: `Gemini API 키가 올바르지 않습니다.${detail}` }
  }
  if (response.status === 401 || response.status === 403) {
    return { kind: 'permission', message: `이 키로는 Gemini API를 호출할 권한이 없습니다.${detail}` }
  }
  if (response.status === 429) {
    return { kind: 'quota', message: `Gemini API 사용량 한도를 넘었습니다. 잠시 후 다시 시도하세요.${detail}` }
  }
  if (response.status === 404) {
    return { kind: 'model-not-found', message: `선택한 모델을 이 키로 사용할 수 없습니다.${detail}` }
  }
  if (response.status >= 500) {
    return { kind: 'server', message: `Gemini 서버 오류입니다.${detail}` }
  }
  return { kind: 'bad-response', message: `Gemini API 요청이 거절되었습니다.${detail}` }
}

function extractVersion(modelId: string): number {
  const match = modelId.match(/gemini-(\d+(?:\.\d+)?)/)
  return match ? Number(match[1]) : 0
}

/** 목록에서 기본으로 쓸 모델을 고른다: 정식 Flash(경량 제외) → 정식 모델 → 첫 번째 순. 같은 그룹이면 버전이 높은 쪽. */
export function pickDefaultModel(models: GeminiModelOption[]): string | null {
  const byVersionDesc = (a: GeminiModelOption, b: GeminiModelOption) =>
    extractVersion(b.id) - extractVersion(a.id)
  const stable = models.filter((m) => !UNSTABLE_MODEL_PATTERN.test(m.id))
  const stableFlash = stable.filter((m) => /flash/i.test(m.id) && !/lite/i.test(m.id))

  const preferred = [...stableFlash].sort(byVersionDesc)[0] ?? [...stable].sort(byVersionDesc)[0]
  return preferred?.id ?? models[0]?.id ?? null
}

export async function listGeminiModels(apiKey: string): Promise<GeminiResult<GeminiModelOption[]>> {
  let response: Response
  try {
    response = await fetch(`${GEMINI_API_BASE_URL}/models?pageSize=1000`, {
      headers: apiKeyHeaders(apiKey),
      signal: AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS),
    })
  } catch (error) {
    if (isTimeoutError(error)) return failure('timeout', 'Gemini 모델 목록 요청 시간이 초과되었습니다.')
    return failure('network', 'Gemini API에 연결하지 못했습니다.')
  }
  if (!response.ok) return { ok: false, error: await readHttpError(response) }

  const parsed = listModelsResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) return failure('bad-response', 'Gemini 모델 목록 응답 형식을 읽지 못했습니다.')

  const models = (parsed.data.models ?? [])
    .filter(
      (m) =>
        m.name.startsWith('models/gemini') &&
        (m.supportedGenerationMethods ?? []).includes('generateContent') &&
        !NON_TEXT_MODEL_PATTERN.test(m.name)
    )
    .map((m) => {
      const id = m.name.slice('models/'.length)
      return { id, displayName: m.displayName ?? id }
    })

  if (models.length === 0) return failure('model-not-found', '이 키로 쓸 수 있는 Gemini 텍스트 모델이 없습니다.')
  return { ok: true, value: models }
}

export interface GeminiJsonRequest {
  apiKey: string
  model: string
  prompt: string
  /** Gemini responseSchema (OpenAPI 부분 집합) */
  responseSchema: Record<string, unknown>
}

/** JSON 응답을 요청하고 모델이 쓴 텍스트 원문을 돌려준다. */
export async function generateGeminiJson(request: GeminiJsonRequest): Promise<GeminiResult<string>> {
  let response: Response
  try {
    response = await fetch(
      `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(request.model)}:generateContent`,
      {
        method: 'POST',
        headers: apiKeyHeaders(request.apiKey),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: request.responseSchema,
          },
        }),
        signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
      }
    )
  } catch (error) {
    if (isTimeoutError(error)) return failure('timeout', 'Gemini 응답 시간이 초과되었습니다.')
    return failure('network', 'Gemini API에 연결하지 못했습니다.')
  }
  if (!response.ok) return { ok: false, error: await readHttpError(response) }

  const parsed = generateResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) return failure('bad-response', 'Gemini 응답 형식을 읽지 못했습니다.')

  const blockReason = parsed.data.promptFeedback?.blockReason
  if (blockReason) return failure('blocked', `Gemini가 요청을 차단했습니다. (${blockReason})`)

  const candidate = parsed.data.candidates?.[0]
  const text = (candidate?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')
    .trim()
  if (!text) {
    const reason = candidate?.finishReason ? ` (${candidate.finishReason})` : ''
    return failure('bad-response', `Gemini가 빈 응답을 보냈습니다.${reason}`)
  }
  return { ok: true, value: text }
}
