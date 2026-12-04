import { useEffect } from 'react'
import {
  queryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { todayKstIso } from '@shared/lib/date'
import { fetchIpoSubscription } from '../api/client'
import { addIsoDays } from '../lib/formatters'

// 오늘(KST)은 청약 경쟁률이 계속 바뀌므로 30초마다 다시 조회한다.
const LIVE_STALE_TIME_MS = 25_000
const LIVE_REFETCH_INTERVAL_MS = 30_000
// 다른 날짜의 일정·인수인 정보는 거의 바뀌지 않으므로 자동 새로고침하지 않는다.
const NON_LIVE_STALE_TIME_MS = 5 * 60_000

export function ipoSubscriptionQueryOptions(date: string) {
  const isLiveDate = date === todayKstIso()

  return queryOptions({
    queryKey: ['ipo-subscription-calendar', date],
    queryFn: () => fetchIpoSubscription(date),
    staleTime: isLiveDate ? LIVE_STALE_TIME_MS : NON_LIVE_STALE_TIME_MS,
    refetchInterval: isLiveDate ? LIVE_REFETCH_INTERVAL_MS : false,
    retry: 1,
  })
}

export function useIpoSubscriptionQuery(date: string) {
  const queryClient = useQueryClient()
  const query = useQuery(ipoSubscriptionQueryOptions(date))
  const isCurrentDateLoaded = query.isSuccess

  // 달력의 이전·다음 날짜를 미리 불러와 화살표로 넘길 때 바로 표시한다.
  useEffect(() => {
    if (!isCurrentDateLoaded) return

    for (const adjacentDate of [addIsoDays(date, -1), addIsoDays(date, 1)]) {
      void queryClient.prefetchQuery(ipoSubscriptionQueryOptions(adjacentDate))
    }
  }, [date, isCurrentDateLoaded, queryClient])

  return query
}
