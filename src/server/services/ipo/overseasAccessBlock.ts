/**
 * 대신·한국투자·IBK 증권은 해외 IP 요청에 데이터 대신 "해외 접속 제한" 안내 페이지를
 * 돌려준다(대신증권은 HTTP 200). 이 페이지를 "진행 중인 청약 없음"으로 오인하지 않고,
 * 재시도로 시간을 쓰지 않도록 구분한다.
 */
const OVERSEAS_BLOCK_MARKERS = [
  '해외에서 서비스가 일시 중단',
  '해외 접속 제한',
  '접속제한 안내',
] as const

export const OVERSEAS_ACCESS_BLOCKED_COVERAGE =
  '증권사가 해외 IP 접속을 차단했습니다. 서버를 한국 리전(icn1)에서 실행해야 경쟁률을 가져올 수 있습니다.'

export function isOverseasAccessBlockedPage(text: string): boolean {
  return OVERSEAS_BLOCK_MARKERS.some((marker) => text.includes(marker))
}
