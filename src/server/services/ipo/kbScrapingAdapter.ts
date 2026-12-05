import { z } from 'zod'
import type {
  IpoCompetitionFeedBroker,
  IpoCompetitionFeedOffering,
  IpoCompetitionFeedResponse,
  IpoDataSource,
} from '@entities/ipo'
import {
  UNKNOWN_DART_CORP_CODE,
  type IpoCompetitionFeedAdapter,
} from './competitionFeedAdapter'
import {
  OVERSEAS_ACCESS_BLOCKED_COVERAGE,
  isOverseasAccessBlockedPage,
} from './overseasAccessBlock'

const KB_RATE_JSON_URL = process.env.KB_IPO_RATE_JSON_URL || ''
const KB_SCHEDULE_URL = process.env.KB_IPO_SCHEDULE_URL || ''
const KB_SCHEDULE_TR_CODE = process.env.KB_IPO_SCHEDULE_TR_CODE || ''
const KB_REFERER = process.env.KB_IPO_REFERER || ''

const SOURCE_NAME = 'KB증권 공모주 청약경쟁률 직접 연동'
const BROKER_ID = 'kb'
const BROKER_NAME = 'KB증권'
const REQUEST_TIMEOUT_MS = 6_000
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// KB증권은 해외 IP 요청을 안내 페이지 없이 TLS 단계에서 끊는다(2026-12-05 확인).
const KB_CONNECTION_DROPPED_COVERAGE =
  'KB증권이 연결을 끊었습니다. 해외 IP에서 접속하면 이렇게 차단됩니다.'

// 청약일정 화면(당일 이후 조회)이 보내는 TR 입력. 2번째 칸은 22자리 다음 조회 키, 5번째 칸은 조회구분 1.
const UPCOMING_SCHEDULE_TR_INPUT = ['', ' '.repeat(22), '', '', '1'].join(',')
const UPCOMING_SCHEDULE_SCREEN_NAME = '[청약일정당일이후조회]'

// KB 공모유형코드. 01 유가증권시장 IPO, 02 코스닥시장 IPO만 공모주로 다룬다.
// (03 실권주, 06 공개매수, 07 채권공모, 08 일반공모는 제외)
const IPO_OFFERING_TYPE_CODES = new Set(['01', '02'])
// 일반청약자 배정 구분. 01 일괄청약일 때 KB 화면은 일반청약자 경쟁률(sbsCmptvR3)과
// 비례배정경쟁률(prprtnAlctSbsCmptvRP3)을 보여준다. 분리·다중청약은 다른 필드를 쓴다.
const BULK_ALLOCATION_METHOD_CODE = '01'

/**
 * 청약일정 TR 응답(grid)의 열 위치. 2026-12-05 KB 화면의 청약일정조회 결과와 대조해 확인했다.
 */
const SCHEDULE_COLUMN = {
  startDate: 1,
  endDate: 2,
  itemCode: 3,
  name: 5,
  offerPrice: 6,
  depositRate: 7,
  maxSubscriptionShares: 8,
  listingDate: 11,
  offeringTypeCode: 15,
  openTime: 40,
  closeTime: 41,
} as const

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

export interface KbScheduleRow {
  itemCode: string
  name: string
  offeringTypeCode: string
  startDate: string
  endDate: string
  offerPrice: number | null
  depositRate: number | null
  maxSubscriptionShares: number | null
  listingDate: string | null
  openTime: string | null
  closeTime: string | null
}

export interface KbCompetitionRate {
  itemCode: string
  allocationMethodCode: string
  generalAllocationShares: number
  equalAllocationShares: number
  proportionalAllocationShares: number
  totalCompetitionRatio: number
  proportionalCompetitionRatio: number
  equalExpectedAllocation: number
  applicantCount: number
}

export interface KbCompetitionRateList {
  createdAt: string | null
  items: Map<string, KbCompetitionRate>
}

const ScheduleResponseSchema = z.object({
  grid: z.array(z.array(z.string().nullable())),
})

const RateListSchema = z.object({
  msgCode: z.literal('0000'),
  createtime: z.string(),
  competitionRateList: z.array(
    z.object({
      isCd: z.string(),
      gnrlSbsPAlctClsfCd: z.string(),
      SUQM3271: z.object({
        detail: z.object({
          grpPoStckC3: z.string(),
          alEqltyStkC: z.string(),
          alPrprtnStkC: z.string(),
          sbsCmptvR3: z.string(),
          prprtnAlctSbsCmptvRP3: z.string(),
          eqltyAlctExpctStkCP3: z.string(),
          '3GrpSbsRqstCnt': z.string(),
        }),
      }),
    })
  ),
})

/** "000000.000"처럼 0으로 채운 KB 숫자 문자열을 읽는다. */
function parseKbNumber(raw: string | null | undefined): number {
  const value = Number((raw ?? '').trim())
  return Number.isFinite(value) ? value : 0
}

function positiveOrNull(value: number): number | null {
  return value > 0 ? value : null
}

function parseKbDate(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').trim()
  if (!/^\d{8}$/.test(digits)) return null
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
}

function parseKbTime(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').trim()
  if (!/^\d{6}$/.test(digits)) return null
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`
}

/** "20261205070602933" (KST, 밀리초 포함) → "2026-12-05T07:06:02+09:00" */
function parseKbCreateTime(raw: string): string | null {
  const match = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/)
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  return `${year}-${month}-${day}T${hour}:${minute}:${second}+09:00`
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim())
  } catch {
    return null
  }
}

/** 청약일정 TR 응답(앞에 빈 줄이 붙은 JSON)에서 청약 행을 읽는다. 형식이 다르면 null. */
export function parseKbSchedule(text: string): KbScheduleRow[] | null {
  const parsed = ScheduleResponseSchema.safeParse(parseJson(text))
  if (!parsed.success) return null

  const rows: KbScheduleRow[] = []
  for (const cells of parsed.data.grid) {
    const cell = (index: number): string => (cells[index] ?? '').trim()
    const startDate = parseKbDate(cell(SCHEDULE_COLUMN.startDate))
    const endDate = parseKbDate(cell(SCHEDULE_COLUMN.endDate))
    const name = cell(SCHEDULE_COLUMN.name)
    const itemCode = cell(SCHEDULE_COLUMN.itemCode)
    if (!startDate || !endDate || !name || !itemCode) continue

    const depositPercent = parseKbNumber(cell(SCHEDULE_COLUMN.depositRate))
    rows.push({
      itemCode,
      name,
      offeringTypeCode: cell(SCHEDULE_COLUMN.offeringTypeCode),
      startDate,
      endDate,
      offerPrice: positiveOrNull(parseKbNumber(cell(SCHEDULE_COLUMN.offerPrice))),
      depositRate:
        depositPercent > 0 && depositPercent <= 100 ? depositPercent / 100 : null,
      maxSubscriptionShares: positiveOrNull(
        parseKbNumber(cell(SCHEDULE_COLUMN.maxSubscriptionShares))
      ),
      listingDate: parseKbDate(cell(SCHEDULE_COLUMN.listingDate)),
      openTime: parseKbTime(cell(SCHEDULE_COLUMN.openTime)),
      closeTime: parseKbTime(cell(SCHEDULE_COLUMN.closeTime)),
    })
  }
  return rows
}

/** 청약경쟁률 JSON(sbsCompRateList.json)을 종목코드별로 읽는다. 형식이 다르면 null. */
export function parseKbCompetitionRateList(
  text: string
): KbCompetitionRateList | null {
  const parsed = RateListSchema.safeParse(parseJson(text))
  if (!parsed.success) return null

  const items = new Map<string, KbCompetitionRate>()
  for (const item of parsed.data.competitionRateList) {
    const detail = item.SUQM3271.detail
    const itemCode = item.isCd.trim()
    items.set(itemCode, {
      itemCode,
      allocationMethodCode: item.gnrlSbsPAlctClsfCd.trim(),
      generalAllocationShares: parseKbNumber(detail.grpPoStckC3),
      equalAllocationShares: parseKbNumber(detail.alEqltyStkC),
      proportionalAllocationShares: parseKbNumber(detail.alPrprtnStkC),
      totalCompetitionRatio: parseKbNumber(detail.sbsCmptvR3),
      proportionalCompetitionRatio: parseKbNumber(detail.prprtnAlctSbsCmptvRP3),
      equalExpectedAllocation: parseKbNumber(detail.eqltyAlctExpctStkCP3),
      applicantCount: parseKbNumber(detail['3GrpSbsRqstCnt']),
    })
  }
  return { createdAt: parseKbCreateTime(parsed.data.createtime), items }
}

function createKbSource(
  fetchedAt: string,
  status: IpoDataSource['status'],
  coverage: string,
  sourceAsOf: string | null = null
): IpoDataSource {
  return {
    name: SOURCE_NAME,
    dataKind: 'broker-direct',
    sourceAsOf,
    fetchedAt,
    status,
    coverage,
  }
}

function toBroker(
  row: KbScheduleRow,
  rate: KbCompetitionRate | undefined,
  source: IpoDataSource
): IpoCompetitionFeedBroker {
  const isBulkAllocation = rate?.allocationMethodCode === BULK_ALLOCATION_METHOD_CODE
  const totalRatio =
    rate && isBulkAllocation ? positiveOrNull(rate.totalCompetitionRatio) : null
  // KB가 비례배정경쟁률을 직접 준다. 값이 없을 때만 다른 증권사처럼 총 경쟁률 × 2를 쓴다.
  const reportedProportionalRatio =
    rate && isBulkAllocation ? positiveOrNull(rate.proportionalCompetitionRatio) : null
  const proportionalRatio =
    reportedProportionalRatio ??
    (totalRatio !== null ? Math.round(totalRatio * 2 * 1000) / 1000 : null)

  return {
    id: BROKER_ID,
    name: BROKER_NAME,
    role: null,
    generalAllocationShares: rate ? positiveOrNull(rate.generalAllocationShares) : null,
    equalAllocationShares: rate ? positiveOrNull(rate.equalAllocationShares) : null,
    proportionalAllocationShares: rate
      ? positiveOrNull(rate.proportionalAllocationShares)
      : null,
    currentTotalCompetitionRatio: totalRatio,
    currentProportionalRatio: proportionalRatio,
    expectedFinalProportionalRatio: null,
    currentEqualExpectedAllocation:
      rate && isBulkAllocation ? positiveOrNull(rate.equalExpectedAllocation) : null,
    expectedEqualAllocation: null,
    applicantCount:
      rate && isBulkAllocation ? positiveOrNull(rate.applicantCount) : null,
    currentTotalDeposit: null,
    expectedFinalTotalDeposit: null,
    estimatedOneShareDeposit: null,
    expectedFinalOneShareDeposit: null,
    applicationFee: null,
    minSubscriptionShares: null,
    subscriptionUnitShares: null,
    subscriptionUnitTiers: [],
    limits:
      row.maxSubscriptionShares !== null
        ? [
            {
              id: `${BROKER_ID}-limit-1`,
              label: '최고청약한도',
              maxShares: row.maxSubscriptionShares,
            },
          ]
        : [],
    onlineSubscriptionNote: null,
    competitionRatioKind: 'broker-proportional',
    proportionalAllocationRoundingRule: null,
    source,
  }
}

function toOffering(
  row: KbScheduleRow,
  rate: KbCompetitionRate | undefined,
  source: IpoDataSource
): IpoCompetitionFeedOffering {
  return {
    dartCorpCode: UNKNOWN_DART_CORP_CODE,
    companyName: row.name,
    offerPrice: row.offerPrice,
    offeringKind: 'ipo',
    depositRate: row.depositRate,
    listingDate: row.listingDate,
    subscriptionOpenAt: row.openTime
      ? `${row.startDate}T${row.openTime}:00+09:00`
      : null,
    subscriptionCloseAt: row.closeTime
      ? `${row.endDate}T${row.closeTime}:00+09:00`
      : null,
    expectedFinalDeposit: null,
    expectedFinalOneShareCost: null,
    marketPrice: null,
    disparityRate: null,
    brokers: [toBroker(row, rate, source)],
  }
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError')
  )
}

function isConnectionDropped(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const cause: unknown = error.cause
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === 'ECONNRESET'
  )
}

class KbFetchError extends Error {
  constructor(
    readonly kind: 'blocked' | 'delayed',
    message: string
  ) {
    super(message)
    this.name = 'KbFetchError'
  }
}

export interface KbScrapingAdapterOptions {
  fetcher?: Fetcher
  now?: () => Date
}

/**
 * KB증권 공개 원천 두 곳을 합친다.
 * - 청약일정 TR: 종목별 청약기간·청약한도·증거금률·상장일 (날짜 필터용)
 * - 청약경쟁률 JSON: 종목별 일반청약자 경쟁률·비례배정경쟁률·청약건수·배정주식수
 * 두 응답은 KB 종목코드(isCd)로 잇는다. 로그인이 필요 없다.
 */
export class KbScrapingAdapter implements IpoCompetitionFeedAdapter {
  private readonly fetcher: Fetcher
  private readonly now: () => Date

  constructor(options: KbScrapingAdapterOptions = {}) {
    this.fetcher = options.fetcher ?? fetch
    this.now = options.now ?? (() => new Date())
  }

  async getCompetitionForDate(date: string): Promise<IpoCompetitionFeedResponse> {
    const fetchedAt = this.now().toISOString()

    if (!KB_RATE_JSON_URL || !KB_SCHEDULE_URL || !KB_SCHEDULE_TR_CODE || !KB_REFERER) {
      return this.emptyResponse(
        fetchedAt,
        'delayed',
        'KB증권 실시간 엔드포인트 미설정 (DART 공시 모드 유지)'
      )
    }

    let scheduleText: string
    let rateText: string
    try {
      ;[scheduleText, rateText] = await Promise.all([
        this.fetchText(KB_SCHEDULE_URL, this.scheduleRequestInit()),
        this.fetchText(KB_RATE_JSON_URL, {
          headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
          cache: 'no-store',
        }),
      ])
    } catch (error) {
      if (error instanceof KbFetchError && error.kind === 'blocked') {
        return this.emptyResponse(fetchedAt, 'unavailable', OVERSEAS_ACCESS_BLOCKED_COVERAGE)
      }
      if (isConnectionDropped(error)) {
        return this.emptyResponse(fetchedAt, 'unavailable', KB_CONNECTION_DROPPED_COVERAGE)
      }
      if (error instanceof KbFetchError) {
        return this.emptyResponse(fetchedAt, 'delayed', error.message)
      }
      return this.emptyResponse(
        fetchedAt,
        'delayed',
        isTimeoutError(error)
          ? 'KB증권 응답이 지연되었습니다.'
          : 'KB증권 페이지 연결에 실패했습니다.'
      )
    }

    const schedule = parseKbSchedule(scheduleText)
    const rateList = parseKbCompetitionRateList(rateText)
    if (schedule === null || rateList === null) {
      return this.emptyResponse(
        fetchedAt,
        'delayed',
        'KB증권 청약일정·경쟁률 응답 형식이 예상과 다릅니다.'
      )
    }

    const rows = schedule.filter(
      (row) =>
        IPO_OFFERING_TYPE_CODES.has(row.offeringTypeCode) &&
        row.startDate <= date &&
        date <= row.endDate
    )
    if (rows.length === 0) {
      return this.emptyResponse(
        fetchedAt,
        'unavailable',
        `KB증권이 ${date}에 청약을 받는 공모주가 없습니다.`
      )
    }

    const source = createKbSource(
      fetchedAt,
      'provisional',
      `KB증권 청약경쟁률에서 ${rows.length}건의 공모주를 수집했습니다. (KB 집계 기준시각 기준, 실시간 아님)`,
      rateList.createdAt
    )
    return {
      source,
      offerings: rows.map((row) =>
        toOffering(row, rateList.items.get(row.itemCode), source)
      ),
    }
  }

  private scheduleRequestInit(): RequestInit {
    const referer = new URL(KB_REFERER)
    return {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json, text/javascript, */*',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: KB_REFERER,
      },
      body: new URLSearchParams({
        sSimPageName: `${referer.pathname}${referer.search}`,
        sSimScrName: UPCOMING_SCHEDULE_SCREEN_NAME,
        sSimTrInput: UPCOMING_SCHEDULE_TR_INPUT,
        sSimTrcd: KB_SCHEDULE_TR_CODE,
        sSimNextGubun: 'false',
        sSimOp: '1',
        isLoadImgManual: '',
      }).toString(),
      cache: 'no-store',
    }
  }

  private async fetchText(url: string, init: RequestInit): Promise<string> {
    const response = await this.fetcher(url, {
      ...init,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await response.text()
    if (isOverseasAccessBlockedPage(text)) {
      throw new KbFetchError('blocked', OVERSEAS_ACCESS_BLOCKED_COVERAGE)
    }
    if (!response.ok) {
      throw new KbFetchError('delayed', `KB증권 응답 오류 (HTTP ${response.status})`)
    }
    return text
  }

  private emptyResponse(
    fetchedAt: string,
    status: IpoDataSource['status'],
    coverage: string
  ): IpoCompetitionFeedResponse {
    return { source: createKbSource(fetchedAt, status, coverage), offerings: [] }
  }
}
