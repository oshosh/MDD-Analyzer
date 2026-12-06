'use client'

import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@shared/ui/dialog'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@shared/ui/card'
import { Button } from '@shared/ui/button'
import { Text } from '@shared/ui/text'
import {
  HelpCircle,
  BookOpen,
  Calculator,
  TrendingUp,
  ShieldAlert,
  Globe,
  Zap,
} from 'lucide-react'
import { ClientOnly } from '@shared/layout/ClientOnly'

type GuideTab = 'mdd' | 'qld'

const TAB_CLASS = 'flex-1 min-w-[140px] rounded-lg py-2 text-xs font-extrabold transition-all flex items-center justify-center gap-1.5'
const TAB_ACTIVE_CLASS = 'bg-card text-foreground shadow-xs dark:bg-blue-600 dark:text-white'
const TAB_IDLE_CLASS = 'text-muted-foreground hover:text-foreground'

export default function MethodologyGuide() {
  const [activeTab, setActiveTab] = useState<GuideTab>('mdd')

  return (
    <ClientOnly>
      <Dialog>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="border-primary/30 hover:bg-primary/10 gap-2 rounded-full font-bold shadow-xs"
          >
            <HelpCircle className="text-primary h-4 w-4" />
            계산 방법
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto p-6">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-2 text-xl font-black tracking-tight">
                <BookOpen className="text-primary h-6 w-6" />
                계산 방법
              </div>
            </DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap rounded-xl bg-muted p-1 border border-border mt-2 gap-1">
            <button
              onClick={() => setActiveTab('mdd')}
              className={`${TAB_CLASS} ${activeTab === 'mdd' ? TAB_ACTIVE_CLASS : TAB_IDLE_CLASS}`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              MDD 지표
            </button>
            <button
              onClick={() => setActiveTab('qld')}
              className={`${TAB_CLASS} ${activeTab === 'qld' ? TAB_ACTIVE_CLASS : TAB_IDLE_CLASS}`}
            >
              <Calculator className="h-3.5 w-3.5" />
              QLD 80:20 규칙
            </button>
          </div>

          {activeTab === 'mdd' && (
            <div className="space-y-6 py-3 text-xs">
              <Card>
                <CardHeader>
                  <CardTitle className="text-primary flex items-center gap-2 font-bold text-sm">
                    <Calculator className="h-4 w-4" /> 기본 지표
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground grid gap-2.5 text-xs leading-relaxed">
                  <p>
                    <strong className="text-foreground">낙폭 (Drawdown):</strong> 전고점 대비 현재 가격의 하락률입니다.
                    <code className="bg-muted text-primary ml-1 rounded px-1.5 py-0.5">
                      DD = (현재가 - 전고점) / 전고점
                    </code>
                  </p>
                  <p>
                    <strong className="text-foreground">MDD:</strong> 기간 중 낙폭의 최솟값입니다.
                    <code className="bg-muted text-primary ml-1 rounded px-1.5 py-0.5">
                      MDD = min(DD)
                    </code>
                  </p>
                  <p>
                    <strong className="text-foreground">샤프 비율 (Sharpe Ratio):</strong> 변동성 한 단위당 초과 수익률입니다.
                    <code className="bg-muted text-primary ml-1 rounded px-1.5 py-0.5">
                      Sharpe = (연수익률 - 무위험금리) / 전체 표준편차
                    </code>
                  </p>
                  <p>
                    <strong className="text-foreground">소티노 비율 (Sortino Ratio):</strong> 하락 변동성 한 단위당 초과 수익률입니다.
                    <code className="bg-muted text-primary ml-1 rounded px-1.5 py-0.5">
                      Sortino = (연수익률 - 무위험금리) / 하방 표준편차
                    </code>
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-primary flex items-center gap-2 font-bold text-sm">
                    <TrendingUp className="h-4 w-4" /> 전체 기간 평균과의 차이
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground space-y-3 text-xs leading-relaxed">
                  <p>
                    지금과 낙폭이 비슷했던 날에 샀을 때의 1년 뒤 수익률에서, 아무 날에나 샀을 때의 1년 뒤 평균 수익률을 뺀 값입니다.
                    표본이 적으면 차이가 우연일 수 있으니 표본 수와 함께 보십시오.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-primary flex items-center gap-2 font-bold text-sm">
                    <Globe className="h-4 w-4" /> 원화 기준 MDD
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground text-xs leading-relaxed">
                  <p>
                    원화 가격 = 달러 가격 × 그날 원/달러 환율. 같은 기간이라도 환율이 움직이면 원화 기준 낙폭은 달러 기준과 달라집니다.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-destructive flex items-center gap-2 font-bold text-sm">
                    <ShieldAlert className="h-4 w-4" /> 참고
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-muted-foreground bg-destructive/10 border-destructive/20 rounded-xl border p-3 text-[11px] leading-relaxed">
                    모든 수치는 과거 가격으로 계산한 결과이며 앞으로의 수익을 뜻하지 않습니다.
                  </p>
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === 'qld' && (
            <div className="space-y-4 py-3 text-xs">
              <Card className="border border-primary/30 bg-primary/5">
                <CardHeader className="pb-2">
                  <CardTitle className="text-primary flex items-center gap-2 text-sm font-bold">
                    <Zap className="h-4 w-4" /> 1. QLD 비중 W
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded-xl border border-border bg-slate-950 p-4 flex items-center justify-center gap-3 text-white font-mono text-sm sm:text-base shadow-inner">
                    <span className="text-xl font-extrabold text-blue-400">W</span>
                    <span className="text-xl font-bold">=</span>
                    <div className="inline-flex flex-col items-center">
                      <span className="text-emerald-400 font-bold border-b-2 border-slate-600 pb-1 px-3">
                        QLD 평가금액
                      </span>
                      <span className="text-slate-300 font-semibold pt-1 px-3">
                        QLD 평가금액 + 달러 예수금
                      </span>
                    </div>
                  </div>
                  <Text variant="small" className="text-muted-foreground block">
                    • <b>W ≥ 88%</b>: 80%를 넘는 만큼 매도<br />
                    • <b>75% &lt; W &lt; 88%</b>: 주문 없음<br />
                    • <b>W ≤ 75%</b>: 현금으로 2분할 매수<br />
                    • 120일선 아래 하락장 규칙에서는 기준이 70% / 75% / 85%로 바뀝니다.
                  </Text>
                </CardContent>
              </Card>

              <Card className="border border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-bold text-foreground">
                    2. 하루 매수 예산
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded-xl border border-border bg-slate-950 p-4 flex flex-wrap items-center justify-center gap-2 text-white font-mono text-xs sm:text-sm shadow-inner leading-relaxed">
                    <span className="text-emerald-400 font-bold">하루 매수 예산</span>
                    <span>=</span>
                    <span className="text-blue-300 font-bold">(현금 - 총자산 × 5%)</span>
                    <span>×</span>
                    <span className="text-amber-400 font-bold">min</span>
                    <span>( 0.30 , 0.10 × ( 1 + 2 × |MDD| ) )</span>
                    <span>×</span>
                    <span className="text-rose-300 font-bold">조정 배수</span>
                  </div>
                  <Text variant="small" className="text-muted-foreground block">
                    • 투입 비율: |MDD| 0%일 때 10%, 20%일 때 14%, 50%일 때 20%. 상한 30%는 |MDD| 100%에서 닿습니다.<br />
                    • 조정 배수: 하락장 규칙 ×0.5, 20일 변동성 50% 초과 ×0.5. 둘 다 해당해도 0.25 아래로 내려가지 않습니다.<br />
                    • 현금이 총자산의 5% 이하이면 매수 주문을 내지 않습니다.
                  </Text>
                </CardContent>
              </Card>

              <Card className="border border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-bold text-foreground">
                    3. 매도 주식 수
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded-xl border border-border bg-slate-950 p-4 flex items-center justify-center gap-3 text-white font-mono text-xs sm:text-sm shadow-inner">
                    <span className="text-rose-400 font-bold">매도 주식 수</span>
                    <span>=</span>
                    <span className="text-slate-400 text-lg">⌊</span>
                    <div className="inline-flex flex-col items-center">
                      <span className="text-slate-200 border-b border-slate-600 pb-1 px-2">
                        QLD 평가액 - (총자산 × 목표 비중)
                      </span>
                      <span className="text-emerald-400 font-bold pt-1 px-2">
                        현재가
                      </span>
                    </div>
                    <span className="text-slate-400 text-lg">⌋</span>
                  </div>
                  <Text variant="small" className="text-muted-foreground block">
                    • 목표 비중은 기본 80%, 하락장 규칙에서 75%입니다. 최소 1주를 매도합니다.<br />
                    • 현재가가 평단가보다 낮으면 매도 주문을 만들지 않습니다.
                  </Text>
                </CardContent>
              </Card>

              <Card className="border border-border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-bold text-foreground">
                    4. 120일 이동평균과 20일 변동성
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
                    <div className="rounded-lg border border-border bg-slate-950 p-3 text-white space-y-1">
                      <div className="text-blue-400 font-bold">SMA120</div>
                      <div className="text-slate-300">Sum(최근 120일 종가) / 120</div>
                      <span className="text-[10px] text-slate-400 block pt-1">최근 3일 종가가 모두 이 값보다 낮으면 하락장 규칙 적용</span>
                    </div>
                    <div className="rounded-lg border border-border bg-slate-950 p-3 text-white space-y-1">
                      <div className="text-emerald-400 font-bold">Vol20 (연환산)</div>
                      <div className="text-slate-300">StdDev(20일 수익률) × √252</div>
                      <span className="text-[10px] text-slate-400 block pt-1">50% 초과 시 매수 예산 ×0.5</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ClientOnly>
  )
}
