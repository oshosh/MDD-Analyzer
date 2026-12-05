import { describe, expect, it } from 'vitest'
import {
  OpenDartIpoAdapter,
  parseDartDateRange,
  parseDartWholeNumber,
  type IpoCache,
} from '@/server/services/ipo/openDartIpoAdapter'

const noCache: IpoCache = {
  read: async <T,>(): Promise<T | null> => null,
  write: async <T,>(): Promise<void> => undefined,
}

const disclosureResponse = {
  status: '000',
  total_page: 1,
  list: [
    {
      corp_code: '01722066',
      corp_name: '빅웨이브로보틱스',
      stock_code: '',
      report_nm: '[정정]증권신고서(지분증권)',
      rcept_no: '20260914000379',
      rcept_dt: '20260914',
    },
    {
      corp_code: '00123456',
      corp_name: '상장사 실권주',
      stock_code: '047920',
      report_nm: '증권신고서(지분증권)',
      rcept_no: '20260914000380',
      rcept_dt: '20260914',
    },
    {
      corp_code: '00999999',
      corp_name: 'ELS 발행사',
      stock_code: '',
      report_nm: '증권신고서(채무증권)',
      rcept_no: '20260914000381',
      rcept_dt: '20260914',
    },
  ],
}

const securitiesResponse = {
  status: '000',
  group: [
    {
      title: '인수인정보',
      list: [
        {
          actnmn: '유진증권',
          actsen: '대표',
          udtcnt: '816,000',
          udtamt: '12,240,000,000',
          udtmth: '잔액인수',
        },
        {
          actnmn: '미래에셋증권',
          actsen: '공동',
          udtcnt: '784,000',
          udtamt: '11,760,000,000',
          udtmth: '잔액인수',
        },
      ],
    },
    {
      title: '증권의종류',
      list: [
        {
          slmthn: '일반공모',
          slprc: '15,000',
          stkcnt: '1,600,000',
        },
      ],
    },
    {
      title: '일반사항',
      list: [
        {
          corp_cls: 'E',
          corp_name: '빅웨이브로보틱스',
          rcept_no: '20260903000077',
          sbd: '2026년 09월 15일 ~ 2026년 09월 16일',
          pymd: '2026년 09월 18일',
          asand: '2026년 09월 18일',
        },
      ],
    },
  ],
}

// 상장사 유상증자: 증권신고서(지분증권)이지만 모집 방법이 신규 공모가 아니다.
const listedRightsOfferingResponse = {
  status: '000',
  group: [
    {
      title: '증권의종류',
      list: [{ slmthn: '주주배정후 실권주 일반공모', slprc: '5,000', stkcnt: '1,000,000' }],
    },
    {
      title: '일반사항',
      list: [
        {
          corp_cls: 'K',
          corp_name: '상장사 실권주',
          rcept_no: '20260914000380',
          sbd: '2026년 09월 15일 ~ 2026년 09월 16일',
        },
      ],
    },
  ],
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function dartFetcher(requests: URL[] = []) {
  return async (url: string): Promise<Response> => {
    const parsed = new URL(url)
    requests.push(parsed)
    if (parsed.pathname.endsWith('/list.json')) return jsonResponse(disclosureResponse)
    if (parsed.pathname.endsWith('/document.xml')) return new Response(null, { status: 404 })
    return jsonResponse(
      parsed.searchParams.get('corp_code') === '00123456'
        ? listedRightsOfferingResponse
        : securitiesResponse
    )
  }
}

function memoryCache(): IpoCache {
  const store = new Map<string, unknown>()
  return {
    read: async <T,>(key: string): Promise<T | null> =>
      store.has(key) ? (store.get(key) as T) : null,
    write: async <T,>(key: string, value: T): Promise<void> => {
      store.set(key, value)
    },
  }
}

describe('OpenDART IPO adapter', () => {
  it('filters polluted disclosure results and maps general IPO metadata by group title', async () => {
    const requests: URL[] = []
    const adapter = new OpenDartIpoAdapter({
      apiKey: 'test-key',
      cache: noCache,
      now: () => new Date('2026-09-15T10:00:00.000Z'),
      concurrency: 1,
      fetcher: dartFetcher(requests),
    })

    const offerings = await adapter.getOfferingsForDate('2026-09-15')

    // 채무증권 공시는 목록 단계에서, 상장사 유상증자는 모집 방법으로 제외된다.
    expect(
      requests
        .filter((url) => url.pathname.endsWith('/estkRs.json'))
        .map((url) => url.searchParams.get('corp_code'))
    ).toEqual(['01722066', '00123456'])
    expect(requests.filter((url) => url.pathname.endsWith('/document.xml'))).toHaveLength(1)

    expect(offerings).toHaveLength(1)
    expect(offerings[0]).toMatchObject({
      id: 'dart-01722066-20260903000077',
      dartReceiptNo: '20260903000077',
      latestDisclosureReceiptNo: '20260914000379',
      subscriptionStartDate: '2026-09-15',
      subscriptionEndDate: '2026-09-16',
      offerPrice: 15_000,
      totalOfferingShares: 1_600_000,
      subscriptionOpenAt: null,
      subscriptionCloseAt: null,
    })
    expect(offerings[0].brokers).toHaveLength(2)
    expect(offerings[0].brokers[0]).toMatchObject({
      name: '유진증권',
      underwritingShares: 816_000,
      generalAllocationShares: 204_000,
      equalAllocationShares: 102_000,
      proportionalAllocationShares: 102_000,
      currentProportionalRatio: null,
    })
  })

  it('includes both dates of a date-only two-day subscription window', async () => {
    const adapter = new OpenDartIpoAdapter({
      apiKey: 'test-key',
      cache: noCache,
      now: () => new Date('2026-09-16T10:00:00.000Z'),
      fetcher: dartFetcher(),
    })

    expect(await adapter.getOfferingsForDate('2026-09-16')).toHaveLength(1)
  })

  it('requests only equity registration statements, not every issuance disclosure', async () => {
    const requests: URL[] = []
    const adapter = new OpenDartIpoAdapter({
      apiKey: 'test-key',
      cache: noCache,
      now: () => new Date('2026-09-15T10:00:00.000Z'),
      fetcher: dartFetcher(requests),
    })

    await adapter.getOfferingsForDate('2026-09-15')

    const list = requests.find((url) => url.pathname.endsWith('/list.json'))
    // pblntf_ty를 함께 보내면 OpenDART가 C001 필터를 무시해 ELS·사채 수십 페이지를 돌려준다.
    expect(list?.searchParams.get('pblntf_detail_ty')).toBe('C001')
    expect(list?.searchParams.has('pblntf_ty')).toBe(false)
    // 조회 시점 법인 구분으로 거르면 이미 상장한 회사의 과거 공모가 빠진다.
    expect(list?.searchParams.has('corp_cls')).toBe(false)
  })

  it('keeps an offering on past dates after the company has listed', async () => {
    const listedNow = {
      ...disclosureResponse,
      list: [{ ...disclosureResponse.list[0], stock_code: '123450' }],
    }
    const listedGeneral = {
      ...securitiesResponse,
      group: securitiesResponse.group.map((group) =>
        group.title === '일반사항'
          ? { ...group, list: [{ ...group.list[0], corp_cls: 'K' }] }
          : group
      ),
    }
    const adapter = new OpenDartIpoAdapter({
      apiKey: 'test-key',
      cache: noCache,
      now: () => new Date('2026-10-20T10:00:00.000Z'),
      fetcher: async (url) => {
        const path = new URL(url).pathname
        if (path.endsWith('/list.json')) return jsonResponse(listedNow)
        if (path.endsWith('/document.xml')) return new Response(null, { status: 404 })
        return jsonResponse(listedGeneral)
      },
    })

    const offerings = await adapter.getOfferingsForDate('2026-09-15')
    expect(offerings.map((offering) => offering.name)).toEqual(['빅웨이브로보틱스'])
  })

  it('drops an offering withdrawn after its registration statement, but keeps a refiled one', async () => {
    const offering = disclosureResponse.list[0]
    function adapterWith(list: (typeof disclosureResponse)['list']) {
      return new OpenDartIpoAdapter({
        apiKey: 'test-key',
        cache: noCache,
        now: () => new Date('2026-09-15T01:00:00.000Z'),
        fetcher: async (url) => {
          const path = new URL(url).pathname
          if (path.endsWith('/list.json')) return jsonResponse({ ...disclosureResponse, list })
          if (path.endsWith('/document.xml')) return new Response(null, { status: 404 })
          return jsonResponse(securitiesResponse)
        },
      })
    }
    // 2026-11-17 에스에프씨처럼 증권신고서 뒤에 철회신고서가 접수된 경우
    const withdrawal = {
      ...offering,
      report_nm: '철회신고서',
      rcept_no: '20260914000500',
    }
    const refiled = {
      ...offering,
      report_nm: '증권신고서(지분증권)',
      rcept_no: '20260914000600',
    }

    const withdrawn = await adapterWith([withdrawal, offering]).getOfferingsForDate('2026-09-15')
    const resubmitted = await adapterWith([refiled, withdrawal, offering]).getOfferingsForDate(
      '2026-09-15'
    )

    expect(withdrawn).toEqual([])
    expect(resubmitted.map((item) => item.name)).toEqual(['빅웨이브로보틱스'])
  })

  it('reuses each securities report when moving across calendar dates', async () => {
    const requests: URL[] = []
    const adapter = new OpenDartIpoAdapter({
      apiKey: 'test-key',
      cache: memoryCache(),
      now: () => new Date('2026-09-15T10:00:00.000Z'),
      fetcher: dartFetcher(requests),
    })

    await adapter.getOfferingsForDate('2026-09-14')
    await adapter.getOfferingsForDate('2026-09-15')
    await adapter.getOfferingsForDate('2026-09-16')

    const estkCalls = requests.filter((url) => url.pathname.endsWith('/estkRs.json'))
    // 날짜 3개를 넘겨도 회사별 증권신고서는 한 번씩만 조회한다.
    expect(estkCalls.map((url) => url.searchParams.get('corp_code')).sort()).toEqual([
      '00123456',
      '01722066',
    ])
    expect(requests.filter((url) => url.pathname.endsWith('/list.json'))).toHaveLength(1)
  })

  it('does not turn ranges or dashes into a guessed numeric value', () => {
    expect(parseDartWholeNumber('15,000')).toBe(15_000)
    expect(parseDartWholeNumber('10,000 ~ 12,000')).toBeNull()
    expect(parseDartWholeNumber('-')).toBeNull()
    expect(parseDartDateRange('2026년 09월 15일 ~ 2026년 09월 16일')).toEqual({
      startDate: '2026-09-15',
      endDate: '2026-09-16',
    })
  })
})
