'use client'

import { describeMarketComparison, type CycleMarketContext } from '../lib/marketContext'

interface CycleMarketContextViewProps {
  context: CycleMarketContext | undefined
  isLoading: boolean
}

/** 일별 종가로 계산한 같은 기간 시장 비교를 문장으로 보여 준다 (AI 없음). */
export function CycleMarketContextView({ context, isLoading }: CycleMarketContextViewProps) {
  if (!context) {
    return isLoading ? <p className="text-xs text-muted-foreground">같은 기간 시장과 비교하는 중…</p> : null
  }

  const sentences = describeMarketComparison(context)
  if (!sentences.benchmark && !sentences.fx) return null

  return (
    <div className="flex flex-col gap-0.5 text-xs leading-relaxed text-foreground/80 sm:text-[13px]">
      {sentences.benchmark && <p>{sentences.benchmark}</p>}
      {sentences.fx && <p className="text-muted-foreground">{sentences.fx}</p>}
    </div>
  )
}
