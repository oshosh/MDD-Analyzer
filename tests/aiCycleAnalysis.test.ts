import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  analyzeDrawdownCycle,
  buildCycleSummaryPrompt,
  type DrawdownCycleQuery,
} from '@features/ai-cycle-analysis/lib/aiCycleService'
import {
  generateGeminiJson,
  listGeminiModels,
  pickDefaultModel,
} from '@features/ai-cycle-analysis/lib/geminiClient'
import {
  buildNewsSearchUrl,
  parseNewsRss,
  toPlainText,
} from '@features/ai-cycle-analysis/lib/periodNewsFetcher'

// 2026-12-06 Google 뉴스 RSS에서 받은 실제 응답의 앞 3건. "QLD"를 퀸즐랜드로 해석한 기사들이다.
const QLD_RSS = readFileSync(path.join(__dirname, 'fixtures/ai-cycle/googleNewsRss.qld.xml'), 'utf8')

const TEST_API_KEY = 'test-gemini-key-0000'
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'

const QLD_CYCLE: DrawdownCycleQuery = {
  symbol: 'QLD',
  peakDate: '2026-06-03',
  troughDate: '2026-11-20',
  drawdown: -0.446,
  isCurrent: true,
}

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function geminiTextResponse(text: string): Response {
  return jsonResponse({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] })
}

/** Google 뉴스는 fixture로, Gemini는 주어진 응답으로 돌려주는 fetch */
function stubFetch(geminiResponse: () => Response) {
  const fetcher = vi.fn<Fetcher>(async (input) => {
    const url = String(input)
    if (url.startsWith('https://news.google.com/')) {
      return new Response(QLD_RSS, { status: 200, headers: { 'content-type': 'application/xml' } })
    }
    if (url.startsWith(GEMINI_BASE)) return geminiResponse()
    return new Response('unexpected', { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Google 뉴스 RSS 파싱', () => {
  it('decodes escaped titles and keeps source and year from the real feed', () => {
    const articles = parseNewsRss(QLD_RSS, 2026, 2026)

    expect(articles).toHaveLength(3)
    expect(articles[0]).toEqual({
      title:
        "Calls for action after man waits hours for ambulance while 'bleeding out' - ABC News & Headlines – Australian Broadcasting Corporation",
      link: expect.stringMatching(/^https:\/\/news\.google\.com\/rss\/articles\//),
      sourceName: 'ABC News & Headlines – Australian Broadcasting Corporation',
      pubYear: 2026,
    })
    for (const article of articles) {
      expect(article.title).not.toMatch(/&(amp|lt|gt|nbsp);|<[^>]+>/)
    }
  })

  it('turns the double-escaped description HTML into plain text', () => {
    const description =
      '&lt;a href="https://news.google.com/x" target="_blank"&gt;Headline&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;ABC News &amp; Headlines&lt;/font&gt;'
    expect(toPlainText(description)).toBe('Headline ABC News & Headlines')
  })

  it('drops articles outside one year around the drawdown period', () => {
    // 실제 기사는 모두 2026년이므로 2020~2021 구간에서는 전부 빠져야 한다.
    expect(parseNewsRss(QLD_RSS, 2020, 2021)).toEqual([])
  })

  it('drops blog sources by the <source> url', () => {
    const blogItem = QLD_RSS.replace('<source url="https://www.abc.net.au">', '<source url="https://someone.tistory.com">')
    const titles = parseNewsRss(blogItem, 2026, 2026).map((a) => a.sourceName)
    expect(titles).not.toContain('ABC News & Headlines – Australian Broadcasting Corporation')
    expect(titles).toHaveLength(2)
  })

  it('adds stock words to US ticker queries so abbreviations are not matched alone', () => {
    const url = new URL(buildNewsSearchUrl('QLD', '2026-06-03', '2026-11-20'))
    expect(url.searchParams.get('q')).toBe(
      '"QLD" (stock OR shares OR ETF) (drop OR decline OR loss OR crisis OR slump) 2026'
    )
  })

  it('keeps the Korean query shape and code-to-name fallback for KR codes', () => {
    const url = new URL(buildNewsSearchUrl('005930.KS', '2021-01-11', '2022-09-30'))
    expect(url.searchParams.get('q')).toBe('삼성전자 (하락 OR 폭락 OR 위기 OR 실적 OR 불황 OR 적자) 2021..2022')
    expect(url.searchParams.get('hl')).toBe('ko')
  })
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

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('invalid-key')
      expect(result.error.message).toContain('API key not valid')
    }
  })

  it('prefers the newest stable non-lite Flash model', () => {
    const models = [
      { id: 'gemini-8.0-flash', displayName: '' },
      { id: 'gemini-9.0-flash-lite', displayName: '' },
      { id: 'gemini-9.0-pro', displayName: '' },
      { id: 'gemini-9.5-flash-preview', displayName: '' },
      { id: 'gemini-9.0-flash', displayName: '' },
    ]
    expect(pickDefaultModel(models)).toBe('gemini-9.0-flash')
  })

  it('falls back to the newest stable model when there is no Flash', () => {
    expect(
      pickDefaultModel([
        { id: 'gemini-9-carbon-preview', displayName: '' },
        { id: 'gemini-8-neon', displayName: '' },
        { id: 'gemini-9-neon', displayName: '' },
      ])
    ).toBe('gemini-9-neon')
    expect(pickDefaultModel([])).toBeNull()
  })
})

describe('Gemini 호출 오류', () => {
  it.each([
    [429, 'quota'],
    [403, 'permission'],
    [404, 'model-not-found'],
    [503, 'server'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    stubFetch(() => jsonResponse({ error: { code: status, message: 'reason' } }, status))

    const result = await generateGeminiJson({ apiKey: TEST_API_KEY, model: 'gemini-9.0-flash', prompt: 'p', responseSchema: {} })

    expect(result).toEqual({ ok: false, error: { kind, message: expect.stringContaining(`${status}: reason`) } })
  })

  it('reports a blocked prompt instead of an empty answer', async () => {
    stubFetch(() => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }))

    const result = await generateGeminiJson({ apiKey: TEST_API_KEY, model: 'm', prompt: 'p', responseSchema: {} })

    expect(result).toEqual({ ok: false, error: { kind: 'blocked', message: expect.stringContaining('SAFETY') } })
  })
})

describe('analyzeDrawdownCycle', () => {
  it('returns news only and never calls Gemini without a user key', async () => {
    const fetcher = stubFetch(() => geminiTextResponse('{}'))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, null)

    expect(result.kind).toBe('news-only')
    expect(result.sources).toHaveLength(3)
    expect(fetcher.mock.calls.some(([input]) => String(input).startsWith(GEMINI_BASE))).toBe(false)
  })

  it('surfaces the Gemini failure instead of a canned explanation', async () => {
    stubFetch(() => jsonResponse({ error: { code: 403, message: 'Request had insufficient authentication scopes.' } }, 403))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, { apiKey: TEST_API_KEY, model: 'gemini-9.0-flash' })

    expect(result.kind).toBe('ai-error')
    if (result.kind === 'ai-error') {
      expect(result.message).toContain('insufficient authentication scopes')
      expect(result.rawResponse).toBeNull()
    }
    // 이전 버전이 실패 시 만들던 대체 문장이 다시 나오면 안 된다.
    expect(JSON.stringify(result)).not.toMatch(/구조적 악재 둔화|200 OK \(Gemini Pro Engine\)/)
  })

  it('returns the model’s own JSON and drops article numbers that do not exist', async () => {
    const modelText = JSON.stringify({
      headline: '나스닥 100 급락으로 2배 레버리지 손실 확대',
      summary: '수집 기사에는 종목과 관련된 내용이 없습니다.',
      basis: 'general-knowledge',
      usedArticleNumbers: [2, 9],
    })
    const fetcher = stubFetch(() => geminiTextResponse(modelText))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, { apiKey: TEST_API_KEY, model: 'gemini-9.0-flash' })

    expect(result).toMatchObject({
      kind: 'ai',
      model: 'gemini-9.0-flash',
      headline: '나스닥 100 급락으로 2배 레버리지 손실 확대',
      basis: 'general-knowledge',
      usedArticleNumbers: [2],
      rawResponse: modelText,
    })

    const geminiCall = fetcher.mock.calls.find(([input]) => String(input).startsWith(GEMINI_BASE))
    expect(String(geminiCall?.[0])).toBe(`${GEMINI_BASE}/models/gemini-9.0-flash:generateContent`)
    const body = JSON.parse(String(geminiCall?.[1]?.body))
    expect(body.generationConfig.responseMimeType).toBe('application/json')
  })

  it('reports a non-JSON answer as an error and keeps the raw text', async () => {
    stubFetch(() => geminiTextResponse('죄송하지만 JSON으로 답할 수 없습니다.'))

    const result = await analyzeDrawdownCycle(QLD_CYCLE, { apiKey: TEST_API_KEY, model: 'gemini-9.0-flash' })

    expect(result).toMatchObject({ kind: 'ai-error', rawResponse: '죄송하지만 JSON으로 답할 수 없습니다.' })
  })
})

describe('buildCycleSummaryPrompt', () => {
  it('lists articles without HTML and marks an ongoing drawdown', () => {
    const prompt = buildCycleSummaryPrompt(QLD_CYCLE, parseNewsRss(QLD_RSS, 2026, 2026))

    expect(prompt).toContain('2026-11-20 현재까지 최저점(하락 진행 중)')
    expect(prompt).toContain('[1] Calls for action after man waits hours')
    expect(prompt).not.toMatch(/&lt;|<a |<font/)
    expect(prompt).not.toMatch(/D램|반도체 치킨게임/)
  })

  it('says so when no article was found', () => {
    expect(buildCycleSummaryPrompt(QLD_CYCLE, [])).toContain('수집된 기사 없음')
  })
})
