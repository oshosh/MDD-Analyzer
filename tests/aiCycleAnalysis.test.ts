import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  analyzeDrawdownCycle,
  attachSources,
  buildCycleSummaryPrompt,
  parseCycleSummary,
  type DrawdownCycleQuery,
} from '@features/ai-cycle-analysis/lib/aiCycleService'
import {
  formatRetryDelay,
  generateGroundedJson,
  listGeminiModels,
  groundingQuotaGroup,
  rankSearchModels,
  type GroundingResult,
} from '@features/ai-cycle-analysis/lib/geminiClient'
import type { CycleMarketContext } from '@features/ai-cycle-analysis/lib/marketContext'

const TEST_API_KEY = 'test-gemini-key-0000'
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const MODEL = 'gemini-9.0-flash'

const QLD_CYCLE: DrawdownCycleQuery = {
  symbol: 'QLD',
  symbolName: 'ProShares Ultra QQQ',
  peakDate: '2021-11-19',
  troughDate: '2022-12-28',
  drawdown: -0.611,
  isCurrent: false,
}

const QLD_CONTEXT: CycleMarketContext = {
  assetChange: -0.652,
  assetCurrency: 'USD',
  fxChange: 0.071,
  benchmarks: [
    { id: 'sp500', label: 'S&P 500', change: -0.198 },
    { id: 'nasdaq100', label: '나스닥 100', change: -0.348 },
  ],
  primaryBenchmarkLabel: 'S&P 500',
  sharpDropDays: [{ date: '2022-09-13', change: -0.108, benchmarkChange: -0.043 }],
}

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const SUMMARY_TEXT = JSON.stringify({
  headline: '2022년 연준 금리 인상으로 나스닥 100이 급락했습니다.',
  companyFactors: ['QLD는 나스닥 100 일간 수익률의 2배를 추종해 하락 폭이 커졌습니다.'],
  marketFactors: ['2022년 연준이 기준금리를 빠르게 올리며 기술주 가치가 낮아졌습니다.', '근거 없이 쓴 문장입니다.'],
  keyDates: [{ date: '2022-09-13', event: '미국 8월 소비자물가가 예상보다 높게 발표됐습니다.' }],
})

/**
 * Gemini 문서(Grounding with Google Search)에 적힌 groundingMetadata 형식을 따른 응답.
 * 실제 키 응답이 아니라 형식 확인용으로 만든 값이다.
 */
function groundedResponse(text: string): Response {
  return jsonResponse({
    candidates: [
      {
        content: { parts: [{ text }] },
        finishReason: 'STOP',
        groundingMetadata: {
          webSearchQueries: ['QLD 2022 하락 원인'],
          searchEntryPoint: { renderedContent: '<div class="chip">QLD 2022 하락 원인</div>' },
          groundingChunks: [
            { web: { uri: 'https://example.test/fed', title: 'example.test' } },
            { web: { uri: 'https://example.test/cpi', title: 'news.test' } },
          ],
          groundingSupports: [
            {
              segment: { startIndex: 0, endIndex: 10, text: '2022년 연준이 기준금리를 빠르게 올리며' },
              groundingChunkIndices: [0],
            },
            {
              segment: { startIndex: 11, endIndex: 20, text: '미국 8월 소비자물가가 예상보다 높게 발표됐습니다.' },
              groundingChunkIndices: [1, 5],
            },
          ],
        },
      },
    ],
  })
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetcher = vi.fn<Fetcher>(async (input, init) => handler(String(input), init))
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

function requestBody(fetcher: ReturnType<typeof stubFetch>, callIndex: number): Record<string, unknown> {
  return JSON.parse(String(fetcher.mock.calls[callIndex]?.[1]?.body))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Gemini 모델 목록', () => {
  it('keeps only text-generation Gemini models', async () => {
    stubFetch(() =>
      jsonResponse({
        models: [
          { name: 'models/gemini-9.0-flash', displayName: 'Gemini 9.0 Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-embedding-9', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-9.0-flash-tts', displayName: 'TTS', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/other-model', displayName: 'Other', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-robotics-er-9-preview', displayName: 'Robotics', supportedGenerationMethods: ['generateContent'] },
        ],
      })
    )

    const result = await listGeminiModels(TEST_API_KEY)

    expect(result).toEqual({ ok: true, value: [{ id: 'gemini-9.0-flash', displayName: 'Gemini 9.0 Flash' }] })
  })

  it('sends the key in a header, never in the URL', async () => {
    const fetcher = stubFetch(() => jsonResponse({ models: [] }))

    await listGeminiModels(TEST_API_KEY)

    const [input, init] = fetcher.mock.calls[0]
    expect(String(input)).not.toContain(TEST_API_KEY)
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(TEST_API_KEY)
  })

  it('reports an invalid key with Google’s reason', async () => {
    stubFetch(() =>
      jsonResponse({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }, 400)
    )

    const result = await listGeminiModels(TEST_API_KEY)

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'invalid-key', detail: expect.stringContaining('400: API key not valid') },
    })
  })

  it('ranks only plain Flash / Flash-Lite models, newest first and Flash before Lite', () => {
    const models = [
      { id: 'gemini-2.5-flash-lite', displayName: '' },
      { id: 'gemini-3.8-flash', displayName: '' },
      { id: 'gemini-3.1-pro', displayName: '' },
      { id: 'gemini-3.1-pro-preview-customtools', displayName: '' },
      { id: 'gemini-3.5-flash-lite', displayName: '' },
      { id: 'gemini-4-neon', displayName: '' },
      { id: 'gemini-3.8-flash-preview', displayName: '' },
      { id: 'gemini-3.5-flash', displayName: '' },
    ]
    expect(rankSearchModels(models)).toEqual([
      'gemini-3.8-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
    ])
    expect(rankSearchModels([{ id: 'gemini-3.1-pro', displayName: '' }])).toEqual([])
  })

  it('puts every Gemini 3+ model in one search quota group and keeps 2.x apart', () => {
    expect(groundingQuotaGroup('gemini-3.8-flash')).toBe('gemini-3+')
    expect(groundingQuotaGroup('gemini-3-flash')).toBe('gemini-3+')
    expect(groundingQuotaGroup('gemini-4-flash')).toBe('gemini-3+')
    expect(groundingQuotaGroup('gemini-2.5-flash-lite')).toBe('gemini-2.5')
    expect(groundingQuotaGroup('gemini-2-flash')).toBe('gemini-2')
  })
})

describe('generateGroundedJson', () => {
  const request = { apiKey: TEST_API_KEY, model: MODEL, prompt: 'p', responseSchema: { type: 'OBJECT' } }

  it('turns on Google Search and asks for JSON', async () => {
    const fetcher = stubFetch(() => groundedResponse(SUMMARY_TEXT))

    const result = await generateGroundedJson(request)

    expect(String(fetcher.mock.calls[0]?.[0])).toBe(`${GEMINI_BASE}/models/${MODEL}:generateContent`)
    const body = requestBody(fetcher, 0)
    expect(body.tools).toEqual([{ google_search: {} }])
    expect(body.generationConfig).toEqual({ responseMimeType: 'application/json', responseSchema: { type: 'OBJECT' } })
    expect(result.ok && result.value.grounding).toEqual({
      sources: [
        { title: 'example.test', uri: 'https://example.test/fed' },
        { title: 'news.test', uri: 'https://example.test/cpi' },
      ],
      supports: [
        { text: '2022년 연준이 기준금리를 빠르게 올리며', sourceIndices: [0] },
        // 존재하지 않는 출처 위치(5)는 버린다.
        { text: '미국 8월 소비자물가가 예상보다 높게 발표됐습니다.', sourceIndices: [1] },
      ],
      webSearchQueries: ['QLD 2022 하락 원인'],
      searchSuggestionsHtml: '<div class="chip">QLD 2022 하락 원인</div>',
    })
  })

  it('retries once without the JSON schema when the model rejects the combination', async () => {
    const fetcher = stubFetch((_url, init) => {
      const body = JSON.parse(String(init?.body))
      return body.generationConfig
        ? jsonResponse({ error: { code: 400, message: 'Tool use with a response mime type is unsupported' } }, 400)
        : groundedResponse(SUMMARY_TEXT)
    })

    const result = await generateGroundedJson(request)

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(requestBody(fetcher, 1).generationConfig).toBeUndefined()
    expect(requestBody(fetcher, 1).tools).toEqual([{ google_search: {} }])
    expect(result.ok).toBe(true)
  })

  it('does not retry on quota errors and names the exhausted quota', async () => {
    const fetcher = stubFetch(() =>
      jsonResponse(
        {
          error: {
            code: 429,
            message: 'You exceeded your current quota.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              { '@type': 'type.googleapis.com/google.rpc.Help', links: [] },
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaMetric: 'metric-a', quotaId: 'RequestsPerDayPerProject-test' }],
              },
              { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
            ],
          },
        },
        429
      )
    )

    const result = await generateGroundedJson(request)

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'quota',
        httpStatus: 429,
        message: '이 모델의 오늘 사용 한도를 다 썼습니다. 약 37초 뒤 다시 쓸 수 있습니다.',
        detail: expect.stringContaining('429: You exceeded your current quota.'),
      },
    })
  })

  it('tells the user to pick a Flash model when the model has no free tier', async () => {
    // 2026-12-07 실제 응답에서 확인한 형식: 무료 등급 한도가 0인 모델(gemini-3.1-pro)을 고른 경우
    stubFetch(() =>
      jsonResponse(
        {
          error: {
            code: 429,
            message:
              'You exceeded your current quota. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.1-pro',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }],
              },
              { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '56442s' },
            ],
          },
        },
        429
      )
    )

    const result = await generateGroundedJson({ ...request, model: 'gemini-3.1-pro' })

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'quota', message: expect.stringContaining('무료 등급에서 쓸 수 없습니다') },
    })
  })

  it.each([
    [403, 'permission'],
    [404, 'model-not-found'],
    [503, 'server'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    stubFetch(() => jsonResponse({ error: { code: status, message: 'reason' } }, status))

    const result = await generateGroundedJson(request)

    expect(result).toMatchObject({ ok: false, error: { kind, detail: `${status}: reason` } })
  })

  it('reports a blocked prompt instead of an empty answer', async () => {
    stubFetch(() => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }))

    const result = await generateGroundedJson(request)

    expect(result).toMatchObject({ ok: false, error: { kind: 'blocked', message: expect.stringContaining('SAFETY') } })
  })
})

describe('buildCycleSummaryPrompt', () => {
  it('gives Gemini the computed market comparison and the sharp drop days', () => {
    const prompt = buildCycleSummaryPrompt(QLD_CYCLE, QLD_CONTEXT)

    expect(prompt).toContain('종목: ProShares Ultra QQQ (QLD)')
    expect(prompt).toContain('종목 등락률(달러 기준): -65.2%')
    expect(prompt).toContain('원/달러 환율 변동: +7.1%')
    expect(prompt).toContain('같은 기간 나스닥 100: -34.8%')
    expect(prompt).toContain('2022-09-13: 종목 -10.8%, 같은 날 S&P 500 -4.3%')
    expect(prompt).toContain('투자 의견')
  })

  it('marks an ongoing drawdown and a missing comparison', () => {
    const prompt = buildCycleSummaryPrompt({ ...QLD_CYCLE, isCurrent: true }, null)

    expect(prompt).toContain('현재까지 최저점, 하락 진행 중')
    expect(prompt).toContain('비교 시세를 받지 못했습니다.')
  })
})

describe('parseCycleSummary', () => {
  it('reads JSON wrapped in a code block', () => {
    expect(parseCycleSummary('```json\n' + SUMMARY_TEXT + '\n```')?.headline).toBe(
      '2022년 연준 금리 인상으로 나스닥 100이 급락했습니다.'
    )
  })

  it('returns null for prose', () => {
    expect(parseCycleSummary('죄송하지만 확인할 수 없습니다.')).toBeNull()
  })
})

describe('attachSources', () => {
  const grounding: GroundingResult = {
    sources: [
      { title: 'a', uri: 'https://a.test' },
      { title: 'b', uri: 'https://b.test' },
    ],
    supports: [{ text: '"연준이 기준금리를\\n 빠르게 올리며"', sourceIndices: [1] }],
    webSearchQueries: [],
    searchSuggestionsHtml: null,
  }

  it('matches a support segment even when JSON escapes and spacing differ, without changing the text', () => {
    const text = '2022년 연준이 기준금리를 빠르게 올리며 기술주 가치가 낮아졌습니다.'
    expect(attachSources(text, grounding)).toEqual({ text, sourceNumbers: [2] })
  })

  it('leaves a sentence without support unmarked', () => {
    expect(attachSources('근거 없이 쓴 문장입니다.', grounding)).toEqual({ text: '근거 없이 쓴 문장입니다.', sourceNumbers: [] })
  })
})

describe('analyzeDrawdownCycle', () => {
  const gemini = { apiKey: TEST_API_KEY, models: [MODEL] }

  it('splits the answer into company, market and date factors with source numbers', async () => {
    stubFetch(() => groundedResponse(SUMMARY_TEXT))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, gemini)

    expect(result.kind).toBe('ai')
    if (result.kind !== 'ai') return
    expect(result.model).toBe(MODEL)
    expect(result.companyFactors).toEqual([
      { text: 'QLD는 나스닥 100 일간 수익률의 2배를 추종해 하락 폭이 커졌습니다.', sourceNumbers: [] },
    ])
    expect(result.marketFactors).toEqual([
      { text: '2022년 연준이 기준금리를 빠르게 올리며 기술주 가치가 낮아졌습니다.', sourceNumbers: [1] },
      { text: '근거 없이 쓴 문장입니다.', sourceNumbers: [] },
    ])
    expect(result.keyDates).toEqual([
      { date: '2022-09-13', text: '미국 8월 소비자물가가 예상보다 높게 발표됐습니다.', sourceNumbers: [2] },
    ])
    expect(result.searchSuggestionsHtml).toBe('<div class="chip">QLD 2022 하락 원인</div>')
    expect(result.rawResponse).toBe(SUMMARY_TEXT)
  })

  it('surfaces the Gemini failure instead of a canned explanation, without trying other models', async () => {
    const fetcher = stubFetch(() =>
      jsonResponse({ error: { code: 403, message: 'Request had insufficient authentication scopes.' } }, 403)
    )

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: [MODEL, 'gemini-2.5-flash-lite'],
    })

    expect(fetcher).toHaveBeenCalledTimes(1)

    expect(result).toMatchObject({
      kind: 'ai-error',
      errorKind: 'permission',
      detail: expect.stringContaining('insufficient authentication scopes'),
      rawResponse: null,
    })
    // 이전 버전이 실패 시 만들던 대체 문장이 다시 나오면 안 된다.
    expect(JSON.stringify(result)).not.toMatch(/구조적 악재 둔화|200 OK \(Gemini Pro Engine\)/)
  })

  // 2026-12-07 무료 등급 키로 gemini-3.8-flash + Google 검색을 호출했을 때 실제로 받은 응답 (세부 정보 없음)
  const FREE_TIER_SEARCH_429 = {
    error: {
      code: 429,
      message:
        'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits.',
      status: 'RESOURCE_EXHAUSTED',
    },
  }

  it('skips the rest of the Gemini 3+ search group after a quota error and answers with a 2.5 model', async () => {
    const fetcher = stubFetch((url) =>
      url.includes('gemini-2.5-flash-lite') ? groundedResponse(SUMMARY_TEXT) : jsonResponse(FREE_TIER_SEARCH_429, 429)
    )

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'],
    })

    expect(fetcher.mock.calls.map(([url]) => String(url).match(/models\/([^:]+)/)?.[1])).toEqual([
      'gemini-3.8-flash',
      'gemini-2.5-flash-lite',
    ])
    expect(result).toMatchObject({ kind: 'ai', model: 'gemini-2.5-flash-lite', basis: 'search' })
  })

  it('answers without search on a free key: Gemini 3+ search is 0 and 2.5 is closed to new keys', async () => {
    // 2026-12-07 실제 상황 재현: 검색을 켜면 3.8 Flash는 429, 2.5 계열은 404. 검색을 끄면 3.8 Flash가 답한다.
    const fetcher = stubFetch((url, init) => {
      const usesSearch = String(init?.body).includes('google_search')
      if (url.includes('gemini-2.5')) {
        return jsonResponse({ error: { code: 404, message: 'This model is no longer available to new users.' } }, 404)
      }
      return usesSearch ? jsonResponse(FREE_TIER_SEARCH_429, 429) : jsonResponse({ candidates: [{ content: { parts: [{ text: SUMMARY_TEXT }] } }] })
    })

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    })

    // 검색: 3.8(429) → 3.x 묶음 건너뜀 → 2.5 두 개(404), 검색 없이: 3.8 성공
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(String(fetcher.mock.calls[3]?.[1]?.body)).not.toContain('google_search')
    expect(result).toMatchObject({ kind: 'ai', model: 'gemini-3.8-flash', basis: 'model-knowledge', sources: [] })
    if (result.kind !== 'ai') return
    expect(result.prompt).toContain('검색 도구 없이')
    expect(result.prompt).toContain('추측하지 마세요')
    expect(result.prompt).not.toContain('Google 검색으로')
    expect(result.headline.sourceNumbers).toEqual([])
  })

  it('says the daily Gemini quota is used up when even the no-search answer fails, listing every attempt', async () => {
    const fetcher = stubFetch(() => jsonResponse(FREE_TIER_SEARCH_429, 429))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash-lite'],
    })

    // 검색: 3.8, 2.5-lite / 검색 없이: Lite 먼저 2.5-lite, 3.8, 3.5 (검색 없이 쓰는 한도는 모델마다 따로다)
    expect(fetcher).toHaveBeenCalledTimes(5)
    expect(result).toMatchObject({
      kind: 'ai-error',
      errorKind: 'quota',
      message: expect.stringContaining('오늘 Gemini 무료 사용량을 다 썼습니다'),
    })
    if (result.kind !== 'ai-error') return
    expect(result.detail?.split('\n').map((line) => line.split(' → ')[0])).toEqual([
      'gemini-3.8-flash',
      'gemini-2.5-flash-lite',
      'gemini-2.5-flash-lite (검색 없이)',
      'gemini-3.8-flash (검색 없이)',
      'gemini-3.5-flash (검색 없이)',
    ])
  })

  it('moves past a busy model (503) and skips models that were closed (404) during search', async () => {
    const fetcher = stubFetch((url, init) => {
      if (url.includes('gemini-2.5')) {
        return jsonResponse({ error: { code: 404, message: 'This model is no longer available to new users.' } }, 404)
      }
      if (String(init?.body).includes('google_search')) return jsonResponse(FREE_TIER_SEARCH_429, 429)
      if (url.includes('gemini-3.5-flash-lite')) {
        return jsonResponse({ error: { code: 503, message: 'This model is currently experiencing high demand.' } }, 503)
      }
      return jsonResponse({ candidates: [{ content: { parts: [{ text: SUMMARY_TEXT }] } }] })
    })

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'],
    })

    expect(fetcher.mock.calls.map(([url]) => String(url).match(/models\/([^:]+)/)?.[1])).toEqual([
      'gemini-3.8-flash', // 검색 429
      'gemini-2.5-flash', // 검색 404
      'gemini-3.5-flash-lite', // 검색 없이 Lite 먼저 → 503
      'gemini-3.8-flash', // 검색 없이 성공 (2.5는 다시 부르지 않음)
    ])
    expect(result).toMatchObject({ kind: 'ai', model: 'gemini-3.8-flash', basis: 'model-knowledge' })
  })

  it('does not fall back to a no-search answer for a key or permission error', async () => {
    const fetcher = stubFetch(() =>
      jsonResponse({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }, 400)
    )

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-2.5-flash-lite'],
    })

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ kind: 'ai-error', errorKind: 'invalid-key' })
  })

  it('stops on a per-minute limit and keeps the wait-time message', async () => {
    const fetcher = stubFetch(() =>
      jsonResponse(
        {
          error: {
            code: 429,
            message: 'Quota exceeded.',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }],
              },
              { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' },
            ],
          },
        },
        429
      )
    )

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, {
      apiKey: TEST_API_KEY,
      models: ['gemini-3.8-flash', 'gemini-2.5-flash-lite'],
    })

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ kind: 'ai-error', message: expect.stringContaining('분당 한도') })
  })

  it('reports a non-JSON answer as an error and keeps the raw text', async () => {
    stubFetch(() => groundedResponse('죄송하지만 JSON으로 답할 수 없습니다.'))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, QLD_CONTEXT, gemini)

    expect(result).toMatchObject({ kind: 'ai-error', rawResponse: '죄송하지만 JSON으로 답할 수 없습니다.' })
  })
})

describe('formatRetryDelay', () => {
  it('formats Google retry delays in Korean units', () => {
    expect(formatRetryDelay(37)).toBe('37초')
    expect(formatRetryDelay(600)).toBe('10분')
    expect(formatRetryDelay(56442)).toBe('15시간 41분')
    expect(formatRetryDelay(7200)).toBe('2시간')
  })
})
