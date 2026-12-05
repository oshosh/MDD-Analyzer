import type {
  IpoCompetitionFeedBroker,
  IpoCompetitionFeedOffering,
  IpoCompetitionFeedResponse,
  IpoDataSource,
} from '@entities/ipo'
import { todayKstIso } from '@shared/lib/date'
import {
  UNKNOWN_DART_CORP_CODE,
  type IpoCompetitionFeedAdapter,
} from './competitionFeedAdapter'
import { normalizeCompanyName } from './daishinScrapingAdapter'

const EUGENE_LIST_URL = process.env.EUGENE_IPO_LIST_URL || ''
const EUGENE_SEARCH_URL = process.env.EUGENE_IPO_SEARCH_URL || ''
const SOURCE_NAME = '유진투자증권 공모주 경쟁률 페이지 스크래핑'

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

export interface EugeneOption {
  code: string
  gubun: string
  name: string
  normalizedName: string
}

export interface EugeneCompetitionDetail {
  code: string
  name: string
  startDate: string
  endDate: string
  refundDate: string
  listingDate: string
  offerPrice: number
  sharesAllocated: number
  competitionRatio: number
  applicantCount: number
  equalExpectedAllocation: number
}

function parseKrNumber(raw: string): number {
  const cleaned = raw.replace(/[,원\s]/g, '')
  const val = parseFloat(cleaned)
  return Number.isFinite(val) ? val : 0
}

/**
 * Parse the select options in svsr410.do
 */
export function parseEugeneSelectOptions(html: string): EugeneOption[] {
  const selectMatch = html.match(
    /<select[^>]*name=["']?input01["']?[^>]*>([\s\S]*?)<\/select>/i
  )
  if (!selectMatch) return []

  const options: EugeneOption[] = []
  const matches = selectMatch[1].matchAll(
    /<option[^>]*value=["']([^"']*)["'][^>]*title=["']([^"']*)["'][^>]*>([^<]*)/gi
  )

  for (const m of matches) {
    const code = m[1].trim()
    const gubun = m[2].trim()
    const rawName = m[3].trim()
    if (!code || !rawName) continue

    options.push({
      code,
      gubun,
      name: rawName,
      normalizedName: normalizeCompanyName(rawName),
    })
  }

  return options
}

/**
 * Parse the detail table returned by svsr410/search.do
 */
export function parseEugeneDetailTable(
  html: string,
  option: EugeneOption
): EugeneCompetitionDetail | null {
  const tableMatch = html.match(/청약경쟁률 정보[\s\S]*?<\/table>/i)
  if (!tableMatch) return null

  const tableHtml = tableMatch[0]

  // Extract cell values via regex or table row parsing
  const startDateMatch = tableHtml.match(
    /청약시작일[\s\S]*?<td[^>]*>([\d.]+)<\/td>/i
  )
  const endDateMatch = tableHtml.match(
    /청약종료일[\s\S]*?<td[^>]*>([\d.]+)<\/td>/i
  )
  const refundDateMatch = tableHtml.match(
    /환불일[\s\S]*?<td[^>]*>([\d.]+)<\/td>/i
  )
  const listingDateMatch = tableHtml.match(
    /상장예정일[\s\S]*?<td[^>]*>([\d.]+)<\/td>/i
  )
  const offerPriceMatch = tableHtml.match(
    /공모가[\s\S]*?<td[^>]*>([\d,]+)<\/td>/i
  )
  const sharesMatch = tableHtml.match(
    /당사공모주수[\s\S]*?<td[^>]*>([\d,]+)<\/td>/i
  )
  const ratioMatch = tableHtml.match(
    /일반고객[\s\S]*?<td[^>]*>([\d,.]+)<\/td>/i
  )
  const applicantMatch = tableHtml.match(/<div id="div_in1">([\d,]+)<\/div>/i)
  const equalMatch = tableHtml.match(/<div id="div_in2">([\d,.]+)<\/div>/i)

  const startDate = startDateMatch ? startDateMatch[1].replace(/\./g, '-') : ''
  const endDate = endDateMatch ? endDateMatch[1].replace(/\./g, '-') : ''
  const refundDate = refundDateMatch ? refundDateMatch[1].replace(/\./g, '-') : ''
  const listingDate = listingDateMatch ? listingDateMatch[1].replace(/\./g, '-') : ''
  const offerPrice = offerPriceMatch ? parseKrNumber(offerPriceMatch[1]) : 0
  const sharesAllocated = sharesMatch ? parseKrNumber(sharesMatch[1]) : 0
  const competitionRatio = ratioMatch ? parseKrNumber(ratioMatch[1]) : 0
  const applicantCount = applicantMatch ? parseKrNumber(applicantMatch[1]) : 0
  const equalExpectedAllocation = equalMatch ? parseKrNumber(equalMatch[1]) : 0

  return {
    code: option.code,
    name: option.name,
    startDate,
    endDate,
    refundDate,
    listingDate,
    offerPrice,
    sharesAllocated,
    competitionRatio,
    applicantCount,
    equalExpectedAllocation,
  }
}

function createEugeneSource(
  fetchedAt: string,
  status: 'provisional' | 'unavailable' | 'delayed',
  coverage: string
): IpoDataSource {
  return {
    name: SOURCE_NAME,
    dataKind: 'broker-direct',
    sourceAsOf: fetchedAt,
    fetchedAt,
    status,
    coverage,
  }
}

function detailToBroker(
  detail: EugeneCompetitionDetail,
  source: IpoDataSource
): IpoCompetitionFeedBroker {
  const generalAllocationShares =
    detail.sharesAllocated > 0 ? detail.sharesAllocated : null
  const equalAllocationShares = generalAllocationShares
    ? Math.floor(generalAllocationShares / 2)
    : null
  const proportionalAllocationShares =
    generalAllocationShares && equalAllocationShares
      ? generalAllocationShares - equalAllocationShares
      : null

  // Korean IPO proportional ratio is 2x total competition ratio (50% proportional pool)
  const currentProportionalRatio =
    detail.competitionRatio > 0
      ? Math.round(detail.competitionRatio * 2 * 100) / 100
      : null

  // Equal allocation per applicant (prefer broker reported number, or calculate equalAllocationShares / applicantCount)
  const currentEqualExpectedAllocation =
    detail.equalExpectedAllocation > 0
      ? detail.equalExpectedAllocation
      : equalAllocationShares && detail.applicantCount > 0
        ? Math.round((equalAllocationShares / detail.applicantCount) * 100) / 100
        : null


  const maxNormalShares = generalAllocationShares
    ? Math.min(Math.floor(generalAllocationShares * 0.1), 20_000)
    : 20_000
  const limits = [
    {
      id: 'eugene-limit-1',
      label: '일반/우대',
      maxShares: maxNormalShares,
    },
  ]

  return {
    id: 'eugene',
    name: '유진투자증권',
    role: null,
    generalAllocationShares,
    equalAllocationShares,
    proportionalAllocationShares,
    currentTotalCompetitionRatio:
      detail.competitionRatio > 0 ? detail.competitionRatio : null,
    currentProportionalRatio,
    expectedFinalProportionalRatio: null,
    currentEqualExpectedAllocation,
    expectedEqualAllocation: null,
    applicantCount: detail.applicantCount > 0 ? detail.applicantCount : null,
    currentTotalDeposit: null,
    expectedFinalTotalDeposit: null,
    estimatedOneShareDeposit: null,
    expectedFinalOneShareDeposit: null,
    applicationFee: 2000,
    minSubscriptionShares: 10,
    subscriptionUnitShares: 10,
    subscriptionUnitTiers: [],
    limits,
    onlineSubscriptionNote: '온라인 청약 수수료 2,000원 (미배정시 환불)',
    competitionRatioKind: 'broker-proportional',
    proportionalAllocationRoundingRule: null,
    source,
  }
}

export interface EugeneScrapingAdapterOptions {
  fetcher?: Fetcher
  now?: () => Date
}

// 유진 청약 목록의 구분값(option title). 020 구주주청약, 030 실권주 일반공모,
// 050 회사채이며, DART 일정과 맞추는 대상은 공모주(040)뿐이다.
const EUGENE_IPO_GUBUN = '040'
const DETAIL_CONCURRENCY = 4
const REQUEST_TIMEOUT_MS = 5_000
// 청약이 끝난 종목의 최종 경쟁률은 바뀌지 않으므로 오래 재사용한다.
const FINISHED_DETAIL_TTL_MS = 6 * 60 * 60 * 1000
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * 목록에는 청약일이 없어서 날짜에 맞는 종목을 고르려면 상세를 열어야 한다.
 * 목록 코드의 앞 4자리는 청약 연도이므로(예: 2026911), 요청 연도와 전년도
 * 공모주만 상세를 조회한다. 연말에 등록돼 이듬해 1월에 청약하는 경우를 위해 전년도를 포함한다.
 */
export function selectEugeneIpoOptionsForDate(
  options: EugeneOption[],
  date: string
): EugeneOption[] {
  const year = Number(date.slice(0, 4))
  const years = new Set([String(year), String(year - 1)])
  return options.filter(
    (option) =>
      option.gubun === EUGENE_IPO_GUBUN && years.has(option.code.slice(0, 4))
  )
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let nextIndex = 0
  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await mapper(items[index])
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  )
  return results
}

export class EugeneScrapingAdapter implements IpoCompetitionFeedAdapter {
  private readonly fetcher: Fetcher
  private readonly now: () => Date
  private readonly finishedDetails = new Map<
    string,
    { expiresAt: number; detail: EugeneCompetitionDetail }
  >()

  constructor(options: EugeneScrapingAdapterOptions = {}) {
    this.fetcher = options.fetcher ?? fetch
    this.now = options.now ?? (() => new Date())
  }

  async getCompetitionForDate(
    date: string
  ): Promise<IpoCompetitionFeedResponse> {
    const fetchedAt = this.now().toISOString()

    if (!EUGENE_LIST_URL || !EUGENE_SEARCH_URL) {
      return this.delayedResponse(
        fetchedAt,
        '유진투자증권 실시간 엔드포인트 미설정 (DART 공시 모드 유지)'
      )
    }

    let options: EugeneOption[]
    try {
      const listRes = await this.fetcher(EUGENE_LIST_URL, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html',
          'Accept-Language': 'ko-KR,ko;q=0.9',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })

      if (!listRes.ok) {
        return this.delayedResponse(
          fetchedAt,
          `유진투자증권 목록 응답 오류 (HTTP ${listRes.status})`
        )
      }

      options = parseEugeneSelectOptions(await listRes.text())
    } catch {
      return this.delayedResponse(
        fetchedAt,
        '유진투자증권 페이지 연결에 실패했습니다.'
      )
    }

    const candidates = selectEugeneIpoOptionsForDate(options, date)
    const results = await mapWithConcurrency(
      candidates,
      DETAIL_CONCURRENCY,
      (option) => this.fetchDetail(option)
    )
    const fetchedDetails = results.filter(
      (detail): detail is EugeneCompetitionDetail => detail !== null
    )
    const details = fetchedDetails.filter(
      (detail) => detail.startDate <= date && date <= detail.endDate
    )

    if (candidates.length > 0 && fetchedDetails.length === 0) {
      return this.delayedResponse(
        fetchedAt,
        '유진투자증권 공모주 상세 페이지를 읽지 못했습니다.'
      )
    }

    const source = createEugeneSource(
      fetchedAt,
      details.length > 0 ? 'provisional' : 'unavailable',
      details.length > 0
        ? `유진투자증권 공모주 경쟁률 페이지에서 ${details.length}건의 데이터를 수집했습니다.`
        : `유진투자증권이 ${date}에 청약을 받는 공모주가 없습니다.`
    )

    const offerings: IpoCompetitionFeedOffering[] = details.map((det) => ({
      dartCorpCode: UNKNOWN_DART_CORP_CODE,
      companyName: det.name,
      offerPrice: det.offerPrice > 0 ? det.offerPrice : null,
      offeringKind: 'ipo' as const,
      depositRate: 0.5,
      listingDate: det.listingDate || null,
      subscriptionOpenAt: det.startDate || null,
      subscriptionCloseAt: det.endDate || null,
      expectedFinalDeposit: null,
      expectedFinalOneShareCost: null,
      marketPrice: null,
      disparityRate: null,
      brokers: [detailToBroker(det, source)],
    }))

    return { source, offerings }
  }

  private async fetchDetail(
    option: EugeneOption
  ): Promise<EugeneCompetitionDetail | null> {
    const currentTime = this.now().getTime()
    const cached = this.finishedDetails.get(option.code)
    if (cached && cached.expiresAt > currentTime) return cached.detail

    try {
      const searchRes = await this.fetcher(EUGENE_SEARCH_URL, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html',
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: EUGENE_LIST_URL,
        },
        body: new URLSearchParams({
          input01: option.code,
          gubunvalue: option.gubun,
        }).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!searchRes.ok) return null

      const detail = parseEugeneDetailTable(await searchRes.text(), option)
      if (!detail?.startDate || !detail.endDate) return null

      if (detail.endDate < todayKstIso(this.now())) {
        this.finishedDetails.set(option.code, {
          expiresAt: currentTime + FINISHED_DETAIL_TTL_MS,
          detail,
        })
      }
      return detail
    } catch {
      return null
    }
  }

  private delayedResponse(
    fetchedAt: string,
    coverage: string
  ): IpoCompetitionFeedResponse {
    return {
      source: createEugeneSource(fetchedAt, 'delayed', coverage),
      offerings: [],
    }
  }
}
