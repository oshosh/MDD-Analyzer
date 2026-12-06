import { z } from 'zod'

/**
 * 사용자가 넣은 Gemini API 키로 Gemini API를 호출한다.
 * 키는 요청 헤더로만 보내고(URL에 넣지 않음) 저장하거나 로그에 남기지 않는다.
 */

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const LIST_MODELS_TIMEOUT_MS = 8_000
// 생각(thinking) 단계가 있는 Flash 모델은 JSON 요약에 30초 넘게 걸리기도 한다 (2026-12-07 gemini-3.8-flash 실측).
const GENERATE_TIMEOUT_MS = 60_000

// 텍스트 요약에 맞지 않는 특수 용도 모델
const NON_TEXT_MODEL_PATTERN = /(embedding|tts|image|audio|live|veo|imagen|aqa|robotics|computer-use)/i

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
  /** HTTP 오류 응답이었을 때의 상태 코드 */
  httpStatus?: number
  /** Google이 보낸 오류 원문 (펼쳐 보기용) */
  detail?: string
  /** 429일 때 분당 한도 초과인지. 분당이면 잠시 뒤 같은 모델로 다시 쓸 수 있다. */
  isPerMinuteQuota?: boolean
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

// google.rpc 오류 세부 정보 중 한도 초과 원인(QuotaFailure)과 재시도 대기(RetryInfo)만 읽는다.
const errorDetailSchema = z.object({
  violations: z
    .array(z.object({ quotaId: z.string().optional(), quotaMetric: z.string().optional() }))
    .optional(),
  retryDelay: z.string().optional(),
})

const errorResponseSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
    status: z.string().optional(),
    details: z.array(z.unknown()).optional(),
  }),
})

interface QuotaDetails {
  quotaIds: string[]
  retryDelaySeconds: number | null
}

function readQuotaDetails(details: unknown[]): QuotaDetails {
  const quotaIds = new Set<string>()
  let retryDelay: string | null = null
  for (const detail of details) {
    const parsed = errorDetailSchema.safeParse(detail)
    if (!parsed.success) continue
    for (const violation of parsed.data.violations ?? []) {
      const id = violation.quotaId ?? violation.quotaMetric
      if (id) quotaIds.add(id)
    }
    retryDelay = parsed.data.retryDelay ?? retryDelay
  }
  const seconds = retryDelay ? Number.parseFloat(retryDelay) : Number.NaN
  return { quotaIds: [...quotaIds], retryDelaySeconds: Number.isFinite(seconds) ? seconds : null }
}

export function formatRetryDelay(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}초`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes}분`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`
}

/** 429 원인을 사람이 할 수 있는 조치로 바꾼다. */
function describeQuotaError(googleMessage: string, quota: QuotaDetails): string {
  const wait = quota.retryDelaySeconds !== null ? ` 약 ${formatRetryDelay(quota.retryDelaySeconds)} 뒤 다시 쓸 수 있습니다.` : ''
  const isFreeTier = quota.quotaIds.some((id) => /FreeTier/i.test(id)) || /free.?tier/i.test(googleMessage)
  if (isFreeTier && /limit:\s*0(?!\d)/.test(googleMessage)) {
    return '이 모델은 무료 등급에서 쓸 수 없습니다.'
  }
  if (quota.quotaIds.some((id) => /PerDay/i.test(id))) {
    return `이 모델의 오늘 사용 한도를 다 썼습니다.${wait}`
  }
  if (quota.quotaIds.some((id) => /PerMinute/i.test(id))) {
    return `요청이 너무 잦아 분당 한도를 넘었습니다.${wait || ' 잠시 후 다시 시도하세요.'}`
  }
  return `Gemini API 사용량 한도를 넘었습니다.${wait}`
}

const groundingMetadataSchema = z.object({
  webSearchQueries: z.array(z.string()).optional(),
  searchEntryPoint: z.object({ renderedContent: z.string().optional() }).optional(),
  groundingChunks: z
    .array(z.object({ web: z.object({ uri: z.string().optional(), title: z.string().optional() }).optional() }))
    .optional(),
  groundingSupports: z
    .array(
      z.object({
        segment: z.object({ text: z.string().optional() }).optional(),
        groundingChunkIndices: z.array(z.number().int()).optional(),
      })
    )
    .optional(),
})

const generateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        groundingMetadata: groundingMetadataSchema.optional(),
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
  return { ...(await classifyHttpError(response)), httpStatus: response.status }
}

async function classifyHttpError(response: Response): Promise<GeminiError> {
  let googleMessage = ''
  let quota: QuotaDetails = { quotaIds: [], retryDelaySeconds: null }
  try {
    const parsed = errorResponseSchema.safeParse(await response.json())
    if (parsed.success) {
      googleMessage = parsed.data.error.message ?? ''
      quota = readQuotaDetails(parsed.data.error.details ?? [])
    }
  } catch {
    // 본문이 JSON이 아니면 상태 코드만으로 판단한다.
  }
  const detail = `${response.status}${googleMessage ? `: ${googleMessage}` : ''}`

  if (response.status === 400 && /api key/i.test(googleMessage)) {
    return { kind: 'invalid-key', message: 'Gemini API 키가 올바르지 않습니다. 키를 다시 복사해 넣어 주세요.', detail }
  }
  if (response.status === 401 || response.status === 403) {
    return { kind: 'permission', message: '이 키로는 Gemini API를 호출할 권한이 없습니다.', detail }
  }
  if (response.status === 429) {
    return {
      kind: 'quota',
      message: describeQuotaError(googleMessage, quota),
      detail,
      isPerMinuteQuota: quota.quotaIds.some((id) => /PerMinute/i.test(id)),
    }
  }
  if (response.status === 404) {
    return { kind: 'model-not-found', message: '이 모델을 이 키로 사용할 수 없습니다.', detail }
  }
  if (response.status >= 500) {
    return { kind: 'server', message: 'Gemini 서버 오류입니다. 잠시 후 다시 시도하세요.', detail }
  }
  return { kind: 'bad-response', message: 'Gemini API가 요청을 거절했습니다.', detail }
}

function extractVersion(modelId: string): number {
  const match = modelId.match(/gemini-(\d+(?:\.\d+)?)/)
  return match ? Number(match[1]) : 0
}

// 정식 Flash / Flash-Lite만 쓴다. Pro는 무료 등급 한도가 0이고, 변형 모델(-customtools 등)은 용도가 다르다.
const SEARCH_MODEL_ID_PATTERN = /^gemini-\d+(?:\.\d+)?-flash(?:-lite)?$/

/**
 * Google 검색 그라운딩 한도를 함께 쓰는 모델 묶음.
 * 2026-12 AI Studio 한도표 기준 "Gemini 3 and newer"는 한 줄로 묶여 있고(무료 등급 하루 0회),
 * Gemini 2.5·2는 버전별로 따로 잡혀 있다.
 */
export function groundingQuotaGroup(modelId: string): string {
  const version = extractVersion(modelId)
  return version >= 3 ? 'gemini-3+' : `gemini-${version}`
}

/** 원인 분석에 시도할 모델 순서: 버전이 높은 쪽 먼저, 같은 버전이면 Flash → Flash-Lite. */
export function rankSearchModels(models: GeminiModelOption[]): string[] {
  const isLite = (id: string) => (id.endsWith('-lite') ? 1 : 0)
  return models
    .map((m) => m.id)
    .filter((id) => SEARCH_MODEL_ID_PATTERN.test(id))
    .sort((a, b) => extractVersion(b) - extractVersion(a) || isLite(a) - isLite(b))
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

export interface GroundingSource {
  title: string
  uri: string
}

export interface GroundingSupport {
  text: string
  /** sources 배열의 0부터 시작하는 위치 */
  sourceIndices: number[]
}

export interface GroundingResult {
  sources: GroundingSource[]
  supports: GroundingSupport[]
  webSearchQueries: string[]
  /** Google이 표시를 요구하는 검색 추천 HTML */
  searchSuggestionsHtml: string | null
}

export interface GroundedGeneration {
  text: string
  grounding: GroundingResult
}

export interface GroundedJsonRequest {
  apiKey: string
  model: string
  prompt: string
  /** Gemini responseSchema (OpenAPI 부분 집합). 모델이 검색 도구와 함께 받지 못하면 빼고 다시 요청한다. */
  responseSchema: Record<string, unknown>
  /** false면 Google 검색 없이 모델 지식만으로 답하게 한다. 기본값 true */
  useGoogleSearch?: boolean
}

function toGroundingResult(metadata: z.infer<typeof groundingMetadataSchema> | undefined): GroundingResult {
  const sources = (metadata?.groundingChunks ?? []).map((chunk) => ({
    title: chunk.web?.title ?? chunk.web?.uri ?? '출처',
    uri: chunk.web?.uri ?? '',
  }))
  const supports = (metadata?.groundingSupports ?? [])
    .map((support) => ({
      text: support.segment?.text ?? '',
      sourceIndices: (support.groundingChunkIndices ?? []).filter((i) => i >= 0 && i < sources.length),
    }))
    .filter((support) => support.text !== '' && support.sourceIndices.length > 0)
  return {
    sources,
    supports,
    webSearchQueries: metadata?.webSearchQueries ?? [],
    searchSuggestionsHtml: metadata?.searchEntryPoint?.renderedContent ?? null,
  }
}

async function postGenerateContent(
  request: GroundedJsonRequest,
  withSchema: boolean
): Promise<GeminiResult<GroundedGeneration>> {
  let response: Response
  try {
    response = await fetch(
      `${GEMINI_API_BASE_URL}/models/${encodeURIComponent(request.model)}:generateContent`,
      {
        method: 'POST',
        headers: apiKeyHeaders(request.apiKey),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
          ...(request.useGoogleSearch === false ? {} : { tools: [{ google_search: {} }] }),
          ...(withSchema
            ? { generationConfig: { responseMimeType: 'application/json', responseSchema: request.responseSchema } }
            : {}),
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
  return { ok: true, value: { text, grounding: toGroundingResult(candidate?.groundingMetadata) } }
}

/**
 * Google 검색 그라운딩을 켜고(useGoogleSearch: false면 끄고) JSON 응답을 요청한다.
 * 일부 모델은 검색 도구와 JSON 스키마를 함께 받지 않으므로, 400으로 거절되면 스키마 없이 한 번 더 요청한다.
 */
export async function generateGroundedJson(request: GroundedJsonRequest): Promise<GeminiResult<GroundedGeneration>> {
  const first = await postGenerateContent(request, true)
  if (first.ok || first.error.kind !== 'bad-response' || first.error.httpStatus !== 400) return first
  return postGenerateContent(request, false)
}
