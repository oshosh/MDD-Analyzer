import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { UNKNOWN_DART_CORP_CODE } from '@/server/services/ipo/competitionFeedAdapter'
import {
  KbScrapingAdapter,
  parseKbCompetitionRateList,
  parseKbSchedule,
} from '@/server/services/ipo/kbScrapingAdapter'
import { OVERSEAS_ACCESS_BLOCKED_COVERAGE } from '@/server/services/ipo/overseasAccessBlock'
import { canonicalBrokerBaseName } from '@/server/services/ipoSubscriptionService'
import { IPO_ADAPTER_TEST_ENV } from './fixtures/ipoAdapterEnv'

// 2026-12-05(토) 한국 IP에서 받은 KB증권 실제 응답. 두 종목 모두 청약 전이라 경쟁률은 0이다.
const RATE_LIST_JSON = readFileSync(
  path.join(__dirname, 'fixtures/kb/sbsCompRateList.json'),
  'utf8'
)
// 청약일정(당일 이후) 조회 응답. 앞쪽에 빈 줄이 붙은 text/html로 온다.
const SCHEDULE_TEXT = readFileSync(
  path.join(__dirname, 'fixtures/kb/scheduleUpcoming.raw.txt'),
  'utf8'
)

const FIXED_TIME = new Date('2026-12-08T02:00:00.000Z')

/**
 * 실제 응답의 마더스제약 경쟁률 필드만 같은 자리수 형식("000000.000")의 값으로 바꾼다.
 * 청약 시작 전이라 실데이터가 0뿐이어서, 0이 아닌 값의 파싱을 확인하려고 만든 파생 fixture다.
 */
function rateListWithLiveValues(): string {
  const payload: unknown = JSON.parse(RATE_LIST_JSON)
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !('competitionRateList' in payload) ||
    !Array.isArray(payload.competitionRateList)
  ) {
    throw new Error('unexpected fixture shape')
  }
  for (const item of payload.competitionRateList) {
    if (item.isNm !== '마더스제약') continue
    Object.assign(item.SUQM3271.detail, {
      sbsCmptvR3: '000412.580',
      prprtnAlctSbsCmptvRP3: '00825.160',
      eqltyAlctExpctStkCP3: '00003.250',
      '3GrpSbsRqstCnt': '000000000046154',
    })
  }
  return JSON.stringify(payload)
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

function createFetcher(rateBody: string, scheduleBody: string) {
  return vi.fn<Fetcher>(async (url) => {
    if (url === IPO_ADAPTER_TEST_ENV.KB_IPO_RATE_JSON_URL) {
      return new Response(rateBody, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url === IPO_ADAPTER_TEST_ENV.KB_IPO_SCHEDULE_URL) {
      return new Response(scheduleBody, {
        status: 200,
        headers: { 'content-type': 'text/html;;charset=utf-8' },
      })
    }
    return new Response('not found', { status: 404 })
  })
}

describe('parseKbSchedule', () => {
  it('reads subscription rows from the real schedule response', () => {
    const rows = parseKbSchedule(SCHEDULE_TEXT)

    expect(rows).toEqual([
      {
        itemCode: '36317',
        name: '마더스제약',
        offeringTypeCode: '02',
        startDate: '2026-12-08',
        endDate: '2026-12-09',
        offerPrice: null,
        depositRate: 0.5,
        maxSubscriptionShares: 10_000,
        listingDate: '2026-12-18',
        openTime: '10:00',
        closeTime: '16:00',
      },
      {
        itemCode: '45965',
        name: '씨아이에스케미칼',
        offeringTypeCode: '02',
        startDate: '2027-01-21',
        endDate: '2027-01-22',
        offerPrice: null,
        depositRate: 0.5,
        maxSubscriptionShares: 33_000,
        listingDate: '2027-02-03',
        openTime: '10:00',
        closeTime: '16:00',
      },
    ])
  })

  it('returns null when the body is not the schedule JSON', () => {
    expect(parseKbSchedule('<html>점검 중</html>')).toBeNull()
  })
})

describe('parseKbCompetitionRateList', () => {
  it('reads allocation pools from the real rate list', () => {
    const list = parseKbCompetitionRateList(RATE_LIST_JSON)

    expect(list?.createdAt).toBe('2026-12-05T07:06:02+09:00')
    expect(list?.items.get('36317')).toEqual({
      itemCode: '36317',
      allocationMethodCode: '01',
      generalAllocationShares: 300_000,
      equalAllocationShares: 150_000,
      proportionalAllocationShares: 150_000,
      totalCompetitionRatio: 0,
      proportionalCompetitionRatio: 0,
      equalExpectedAllocation: 0,
      applicantCount: 0,
    })
  })
})

describe('KbScrapingAdapter', () => {
  it('returns the offering subscribed on the requested date with KB pools and limit', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: createFetcher(RATE_LIST_JSON, SCHEDULE_TEXT),
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-08')

    expect(response.source.status).toBe('provisional')
    expect(response.source.dataKind).toBe('broker-direct')
    expect(response.source.sourceAsOf).toBe('2026-12-05T07:06:02+09:00')
    expect(response.offerings).toHaveLength(1)

    const [offering] = response.offerings
    expect(offering.dartCorpCode).toBe(UNKNOWN_DART_CORP_CODE)
    expect(offering.companyName).toBe('마더스제약')
    expect(offering.offeringKind).toBe('ipo')
    expect(offering.depositRate).toBe(0.5)
    expect(offering.listingDate).toBe('2026-12-18')
    expect(offering.subscriptionOpenAt).toBe('2026-12-08T10:00:00+09:00')
    expect(offering.subscriptionCloseAt).toBe('2026-12-09T16:00:00+09:00')

    const [broker] = offering.brokers
    expect(broker.id).toBe('kb')
    expect(broker.name).toBe('KB증권')
    expect(broker.generalAllocationShares).toBe(300_000)
    expect(broker.equalAllocationShares).toBe(150_000)
    expect(broker.proportionalAllocationShares).toBe(150_000)
    expect(broker.limits).toEqual([
      { id: 'kb-limit-1', label: '최고청약한도', maxShares: 10_000 },
    ])
    // 청약 시작 전에는 경쟁률·청약건수가 0이므로 값이 없는 것으로 둔다.
    expect(broker.currentTotalCompetitionRatio).toBeNull()
    expect(broker.currentProportionalRatio).toBeNull()
    expect(broker.applicantCount).toBeNull()
  })

  it('uses the proportional ratio KB reports instead of doubling the total ratio', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: createFetcher(rateListWithLiveValues(), SCHEDULE_TEXT),
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-09')
    const broker = response.offerings[0]?.brokers[0]

    expect(broker?.currentTotalCompetitionRatio).toBe(412.58)
    expect(broker?.currentProportionalRatio).toBe(825.16)
    expect(broker?.currentEqualExpectedAllocation).toBe(3.25)
    expect(broker?.applicantCount).toBe(46_154)
  })

  it('reports no KB subscription on a date outside every schedule', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: createFetcher(RATE_LIST_JSON, SCHEDULE_TEXT),
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-10')

    expect(response.offerings).toEqual([])
    expect(response.source.status).toBe('unavailable')
    expect(response.source.coverage).toBe(
      'KB증권이 2026-12-10에 청약을 받는 공모주가 없습니다.'
    )
  })

  it('reports an overseas block page instead of "no subscription"', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: async () =>
        new Response('<html><title>해외 접속 제한 안내</title></html>', {
          status: 403,
        }),
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-08')

    expect(response.offerings).toEqual([])
    expect(response.source.status).toBe('unavailable')
    expect(response.source.coverage).toBe(OVERSEAS_ACCESS_BLOCKED_COVERAGE)
  })

  it('reports a dropped TLS connection (how KB answers overseas IPs) as blocked', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: async () => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('socket hang up'), {
            code: 'ECONNRESET',
          }),
        })
      },
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-08')

    expect(response.offerings).toEqual([])
    expect(response.source.status).toBe('unavailable')
    expect(response.source.coverage).toContain('연결을 끊었습니다')
  })

  it('reports a timeout as delayed', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      },
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-08')

    expect(response.offerings).toEqual([])
    expect(response.source.status).toBe('delayed')
  })

  it('reports a changed response format as delayed instead of "no subscription"', async () => {
    const adapter = new KbScrapingAdapter({
      fetcher: createFetcher('{"msgCode":"0000"}', SCHEDULE_TEXT),
      now: () => FIXED_TIME,
    })

    const response = await adapter.getCompetitionForDate('2026-12-08')

    expect(response.offerings).toEqual([])
    expect(response.source.status).toBe('delayed')
  })

  it('sends the upcoming-schedule request the KB page sends', async () => {
    const fetcher = createFetcher(RATE_LIST_JSON, SCHEDULE_TEXT)
    const adapter = new KbScrapingAdapter({ fetcher, now: () => FIXED_TIME })

    await adapter.getCompetitionForDate('2026-12-08')

    const scheduleCall = fetcher.mock.calls.find(
      ([url]) => url === IPO_ADAPTER_TEST_ENV.KB_IPO_SCHEDULE_URL
    )
    const init: RequestInit | undefined = scheduleCall?.[1]
    expect(init?.method).toBe('POST')
    const body = new URLSearchParams(String(init?.body))
    expect(body.get('sSimTrcd')).toBe(IPO_ADAPTER_TEST_ENV.KB_IPO_SCHEDULE_TR_CODE)
    expect(body.get('sSimTrInput')).toBe(`,${' '.repeat(22)},,,1`)
    expect(body.get('sSimPageName')).toBe('/context-51')
  })
})

describe('KB broker name in DART', () => {
  it('matches DART "케이비증권" with the feed broker "KB증권"', () => {
    expect(canonicalBrokerBaseName('케이비증권')).toBe(
      canonicalBrokerBaseName('KB증권')
    )
  })
})
