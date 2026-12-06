/**
 * 하락 구간(고점~저점) 전후의 뉴스 헤드라인을 Google 뉴스 RSS 검색으로 모은다.
 * 검색 결과를 그대로 가져올 뿐 임베딩·색인 같은 검색 증강 단계는 없다.
 */

export interface PeriodNewsArticle {
  title: string
  link: string
  sourceName: string | null
  pubYear: number | null
}

const NEWS_REQUEST_TIMEOUT_MS = 3_500
const MAX_ARTICLES = 5
const MIN_TITLE_LENGTH = 6

// 6자리 종목 코드만 넘어왔을 때 검색에 쓸 한글 종목명
const KR_CODE_NAME_FALLBACK: Record<string, string> = {
  '035420': '네이버 NAVER',
  '005930': '삼성전자',
  '000660': 'SK하이닉스',
  '035720': '카카오 Kakao',
  '005380': '현대차',
  '000270': '기아',
  '010140': '삼성중공업',
  '009540': 'HD한국조선해양',
  '051910': 'LG화학',
  '373220': 'LG에너지솔루션',
  '207940': '삼성바이오로직스',
}

// 언론사가 아닌 블로그·개인 게시물 출처
const NOISE_SOURCE_PATTERNS = [
  'blog.naver.com',
  'tistory.com',
  'blogspot.com',
  'medium.com',
  'Naver Blog',
  '네이버 블로그',
]

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      return String.fromCodePoint(parseInt(body.slice(2), 16))
    }
    if (body.startsWith('#')) {
      return String.fromCodePoint(parseInt(body.slice(1), 10))
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity
  })
}

/** RSS 필드 값을 사람이 읽는 평문으로 바꾼다. 설명 필드는 HTML이 한 번 더 이스케이프되어 온다. */
export function toPlainText(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  const withoutTags = decodeHtmlEntities(unwrapped).replace(/<[^>]+>/g, ' ')
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim()
}

function readTag(block: string, tag: string): string | null {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))
  return match ? match[1] : null
}

function readSourceUrl(block: string): string {
  return block.match(/<source\s+url="([^"]*)"/)?.[1] ?? ''
}

function resolveDisplayName(cleanSymbol: string, symbolName?: string): string {
  const name = symbolName?.trim() ?? ''
  const isTickerLike = name === '' || /\.(KS|KQ)$/i.test(name) || /^\d{6}$/.test(name)
  if (!isTickerLike) return name
  return KR_CODE_NAME_FALLBACK[cleanSymbol] ?? cleanSymbol
}

export function buildNewsSearchUrl(
  symbol: string,
  peakDate: string,
  troughDate: string,
  symbolName?: string
): string {
  const peakYear = peakDate.slice(0, 4)
  const troughYear = troughDate.slice(0, 4)
  const yearQuery = peakYear === troughYear ? peakYear : `${peakYear}..${troughYear}`

  const cleanSymbol = symbol.trim().split('.')[0].toUpperCase()
  const isKrCode = /^\d{6}$/.test(cleanSymbol)
  const displayName = resolveDisplayName(cleanSymbol, symbolName)

  // 미국 티커가 다른 단어의 약어와 겹치는 경우(예: QLD = 퀸즐랜드)를 줄이려고 증시 관련 단어를 함께 건다.
  const queryText = isKrCode
    ? `${displayName} (하락 OR 폭락 OR 위기 OR 실적 OR 불황 OR 적자) ${yearQuery}`
    : `"${displayName}" (stock OR shares OR ETF) (drop OR decline OR loss OR crisis OR slump) ${yearQuery}`

  const locale = isKrCode ? 'hl=ko&gl=KR&ceid=KR:ko' : 'hl=en-US&gl=US&ceid=US:en'
  return `https://news.google.com/rss/search?q=${encodeURIComponent(queryText)}&${locale}`
}

export function parseNewsRss(xml: string, peakYear: number, troughYear: number): PeriodNewsArticle[] {
  const articles: PeriodNewsArticle[] = []

  for (const itemMatch of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    if (articles.length >= MAX_ARTICLES) break
    const block = itemMatch[1]

    const title = toPlainText(readTag(block, 'title') ?? '')
    const link = toPlainText(readTag(block, 'link') ?? '')
    const sourceNameRaw = readTag(block, 'source')
    const sourceName = sourceNameRaw ? toPlainText(sourceNameRaw) : null
    const sourceUrl = readSourceUrl(block)

    const isNoise = NOISE_SOURCE_PATTERNS.some(
      (pattern) =>
        title.includes(pattern) ||
        link.includes(pattern) ||
        sourceUrl.includes(pattern) ||
        (sourceName?.includes(pattern) ?? false)
    )
    if (isNoise || title.length < MIN_TITLE_LENGTH) continue

    const pubDate = new Date(toPlainText(readTag(block, 'pubDate') ?? ''))
    const pubYear = Number.isNaN(pubDate.getTime()) ? null : pubDate.getUTCFullYear()
    // 고점 1년 전 ~ 저점 1년 후 사이 기사만 남긴다.
    if (pubYear !== null && (pubYear < peakYear - 1 || pubYear > troughYear + 1)) continue

    articles.push({ title, link, sourceName, pubYear })
  }

  return articles
}

export async function fetchNewsForPeriod(
  symbol: string,
  peakDate: string,
  troughDate: string,
  symbolName?: string
): Promise<PeriodNewsArticle[]> {
  const url = buildNewsSearchUrl(symbol, peakDate, troughDate, symbolName)
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(NEWS_REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) return []
    const xml = await response.text()
    return parseNewsRss(xml, Number(peakDate.slice(0, 4)), Number(troughDate.slice(0, 4)))
  } catch (error) {
    console.warn(`[Period News] ${symbol} 뉴스 수집 실패:`, error)
    return []
  }
}
