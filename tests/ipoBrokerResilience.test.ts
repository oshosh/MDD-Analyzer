import { describe, expect, it } from 'vitest'
import type { IpoCompetitionFeedResponse } from '@entities/ipo'
import { CompositeScrapingAdapter } from '../src/server/services/ipo/compositeScrapingAdapter'
import { DaishinScrapingAdapter } from '../src/server/services/ipo/daishinScrapingAdapter'
import { EugeneScrapingAdapter } from '../src/server/services/ipo/eugeneScrapingAdapter'
import { IbkScrapingAdapter } from '../src/server/services/ipo/ibkScrapingAdapter'
import { KoreaInvestScrapingAdapter } from '../src/server/services/ipo/koreaInvestScrapingAdapter'
import { MiraeScrapingAdapter } from '../src/server/services/ipo/miraeScrapingAdapter'
import { OVERSEAS_ACCESS_BLOCKED_COVERAGE } from '../src/server/services/ipo/overseasAccessBlock'
import { createShortLivedCompetitionCache } from '../src/server/services/ipoSubscriptionService'

// 대신증권이 해외 IP 요청에 HTTP 200으로 돌려주는 안내 페이지(2026-12-04 확인)의 핵심 문구.
const DAISHIN_OVERSEAS_BLOCK_HTML = `<!DOCTYPE html><html lang="ko"><head><title>서비스 이용 안내</title></head>
<body><div class="notice-container"><h2>보안강화 조치가 필요하여,</h2>
<h2>해외에서 서비스가 일시 중단 됩니다.</h2></div></body></html>`

// IBK 게이트웨이가 해외 IP 요청에 돌려주는 안내 페이지의 핵심 문구.
const IBK_OVERSEAS_BLOCK_HTML = `<!DOCTYPE html><html lang="ko"><head><title>접속제한 안내</title></head><body></body></html>`

// 한국투자증권이 해외 IP 요청에 HTTP 403으로 돌려주는 안내 페이지(2026-12-05 확인)의 핵심 문구.
const KIS_OVERSEAS_BLOCK_HTML = `<!DOCTYPE html><html lang="ko"><head><title>해외 접속 제한 안내</title></head>
<body><p>해외에서 이용하실 수 없습니다.</p></body></html>`

const FIXED_TIME = new Date('2026-12-04T01:00:00.000Z')

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html' } })
}

function feedResponse(name: string): IpoCompetitionFeedResponse {
  return {
    source: {
      name,
      dataKind: 'broker-direct',
      sourceAsOf: FIXED_TIME.toISOString(),
      fetchedAt: FIXED_TIME.toISOString(),
      status: 'provisional',
      coverage: name,
    },
    offerings: [],
  }
}

describe('broker overseas access block', () => {
  it('reports the Daishin overseas notice as unavailable instead of "no offerings"', async () => {
    const adapter = new DaishinScrapingAdapter({
      fetcher: async () => htmlResponse(DAISHIN_OVERSEAS_BLOCK_HTML),
      now: () => FIXED_TIME,
    })

    const result = await adapter.getCompetitionForDate('2026-12-04')

    expect(result.offerings).toEqual([])
    expect(result.source.status).not.toBe('provisional')
    expect(result.source.coverage).toBe(OVERSEAS_ACCESS_BLOCKED_COVERAGE)
  })

  it('reports the Korea Investment overseas notice as unavailable', async () => {
    const adapter = new KoreaInvestScrapingAdapter({
      fetcher: async () => htmlResponse(KIS_OVERSEAS_BLOCK_HTML, 403),
      now: () => FIXED_TIME,
    })

    const result = await adapter.getCompetitionForDate('2026-12-04')

    expect(result.offerings).toEqual([])
    expect(result.source.status).toBe('unavailable')
    expect(result.source.coverage).toBe(OVERSEAS_ACCESS_BLOCKED_COVERAGE)
  })

  it('does not retry IBK when the gateway returns the overseas notice', async () => {
    let calls = 0
    const adapter = new IbkScrapingAdapter(async () => {
      calls += 1
      return htmlResponse(IBK_OVERSEAS_BLOCK_HTML)
    })

    const result = await adapter.getCompetitionForDate('2026-12-04')

    expect(calls).toBe(1)
    expect(result.source.status).toBe('unavailable')
    expect(result.source.coverage).toBe(OVERSEAS_ACCESS_BLOCKED_COVERAGE)
  })
})

describe('competition feed latency', () => {
  it('answers with the other brokers when one broker never responds', async () => {
    const notFound = async (): Promise<Response> => htmlResponse('', 404)
    const composite = new CompositeScrapingAdapter({
      bridgeAdapter: {
        getCompetitionForDate: async () => ({
          ...feedResponse('bridge'),
          source: { ...feedResponse('bridge').source, status: 'unavailable' },
        }),
      },
      // 응답하지 않는 증권사
      daishinAdapter: new DaishinScrapingAdapter({
        fetcher: () => new Promise<Response>(() => undefined),
        now: () => FIXED_TIME,
      }),
      eugeneAdapter: new EugeneScrapingAdapter({ fetcher: notFound, now: () => FIXED_TIME }),
      miraeAdapter: new MiraeScrapingAdapter({ fetcher: notFound, now: () => FIXED_TIME }),
      koreaInvestAdapter: new KoreaInvestScrapingAdapter({
        fetcher: notFound,
        now: () => FIXED_TIME,
      }),
      ibkAdapter: new IbkScrapingAdapter(notFound),
      now: () => FIXED_TIME,
      brokerDeadlineMs: 50,
    })

    const startedAt = Date.now()
    const result = await composite.getCompetitionForDate('2026-12-04')

    expect(Date.now() - startedAt).toBeLessThan(1_000)
    expect(result.offerings).toEqual([])
  })

  it('shares one broker request per date for a short time', async () => {
    let currentTime = 0
    const calls: string[] = []
    const cached = createShortLivedCompetitionCache(
      {
        getCompetitionForDate: async (date) => {
          calls.push(date)
          return feedResponse(date)
        },
      },
      20_000,
      () => currentTime
    )

    await Promise.all([
      cached.getCompetitionForDate('2026-12-04'),
      cached.getCompetitionForDate('2026-12-04'),
    ])
    await cached.getCompetitionForDate('2026-12-05')
    currentTime = 19_999
    await cached.getCompetitionForDate('2026-12-04')
    expect(calls).toEqual(['2026-12-04', '2026-12-05'])

    currentTime = 20_000
    await cached.getCompetitionForDate('2026-12-04')
    expect(calls).toEqual(['2026-12-04', '2026-12-05', '2026-12-04'])
  })

  it('does not keep a failed broker request in the cache', async () => {
    let attempt = 0
    const cached = createShortLivedCompetitionCache(
      {
        getCompetitionForDate: async (date) => {
          attempt += 1
          if (attempt === 1) throw new Error('temporary failure')
          return feedResponse(date)
        },
      },
      20_000,
      () => 0
    )

    await expect(cached.getCompetitionForDate('2026-12-04')).rejects.toThrow()
    await expect(cached.getCompetitionForDate('2026-12-04')).resolves.toMatchObject({
      offerings: [],
    })
    expect(attempt).toBe(2)
  })
})
