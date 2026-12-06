'use client'

import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { Card, CardContent, CardHeader, CardTitle } from '@shared/ui/card'
import { Badge } from '@shared/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@shared/ui/tooltip'
import { formatPercent } from '@shared/lib/format'
import type { BuySignal, RawApiResponse } from '@entities/mdd'
import type { CallbackDataParams } from 'echarts/types/dist/shared'
import { cn } from '@shared/lib/utils'
import {
  Info,
  TrendingUp,
  ShieldCheck,
  AlertCircle,
  Zap,
  HelpCircle,
  BarChart2,
  MousePointerClick,
} from 'lucide-react'
import { useAtomValue } from 'jotai'
import { themeAtom } from '@shared/lib/theme'

interface BuySignalPanelProps {
  signals: RawApiResponse['buy_signal']
}

const SIGNAL_GUIDE = [
  {
    level: 5,
    label: '극단적 하락',
    desc: '낙폭 백분위 95% 초과. 과거 거래일의 95% 이상보다 깊은 하락.',
    color: 'bg-purple-600',
  },
  {
    level: 4,
    label: '깊은 하락',
    desc: '낙폭 백분위 85~95%. 과거에 드물었던 깊이의 하락.',
    color: 'bg-blue-600',
  },
  {
    level: 3,
    label: '조정',
    desc: '낙폭 백분위 60~85%. 고점 대비 의미 있게 내려온 구간.',
    color: 'bg-sky-500',
  },
  {
    level: 2,
    label: '보통',
    desc: '낙폭 백분위 20~60%. 일상적인 변동 범위.',
    color: 'bg-slate-400',
  },
  {
    level: 1,
    label: '고점 부근',
    desc: '낙폭 백분위 20% 이하. 전고점에 가까운 구간.',
    color: 'bg-red-500',
  },
]

const SIGNAL_ICONS: Record<number, React.ReactNode> = {
  1: <AlertCircle className="h-5 w-5 text-red-500" />,
  2: <Info className="h-5 w-5 text-slate-400" />,
  3: <ShieldCheck className="h-5 w-5 text-sky-500" />,
  4: <Zap className="h-5 w-5 text-blue-600" />,
  5: <TrendingUp className="h-5 w-5 text-purple-600" />,
}


/** 둘 중 하나라도 값이 없으면 차이를 만들지 않는다 (빈 값을 0으로 채우지 않음). */
function differenceOrNull(value: number | null | undefined, baseline: number | null | undefined): number | null {
  if (value === null || value === undefined || baseline === null || baseline === undefined) return null
  return value - baseline
}

function DistributionChart({ signal }: { signal: BuySignal }) {
  const chartRef = useRef<HTMLDivElement>(null)
  const theme = useAtomValue(themeAtom)

  useEffect(() => {
    if (!chartRef.current) return
    const chart = echarts.init(
      chartRef.current,
      theme === 'dark' ? 'dark' : undefined
    )

    const worst = (signal.worst_return_1y ?? -0.5) * 100
    const best = (signal.best_return_1y ?? 1) * 100
    const current = (signal.historical_return_1y ?? 0) * 100

    const option: echarts.EChartsOption = {
      backgroundColor: 'transparent',
      grid: { top: 10, bottom: 25, left: 10, right: 10 },
      xAxis: {
        type: 'value',
        min: Math.min(worst, 0) - 10,
        max: Math.max(best, 0) + 10,
        axisLabel: { show: true, fontSize: 9, formatter: '{value}%' },
        splitLine: { show: false },
        axisLine: { show: true, lineStyle: { color: '#ccc' } },
      },
      yAxis: { type: 'category', show: false },
      series: [
        {
          name: 'offset',
          type: 'bar',
          stack: 'all',
          silent: true,
          data: [worst],
          itemStyle: {
            color: 'transparent',
          },
          barWidth: 8,
        },
        {
          name: 'range',
          type: 'bar',
          stack: 'all',
          silent: true,
          data: [best - worst],
          itemStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
              { offset: 0, color: '#ef4444' },
              { offset: 0.5, color: '#3b82f6' },
              { offset: 1, color: '#10b981' },
            ]),
            borderRadius: 10,
            opacity: 0.3,
          },
          barWidth: 8,
        },
        {
          name: 'Average',
          type: 'scatter',
          symbol: 'diamond',
          symbolSize: 14,
          data: [[current, 0]],
          itemStyle: {
            color: '#3b82f6',
            shadowBlur: 5,
            shadowColor: 'rgba(0,0,0,0.3)',
          },
          label: {
            show: true,
            position: 'top',
            formatter: (params: CallbackDataParams) => {
              const data = params.data as number[]
              return `AVG: ${data[0].toFixed(1)}%`
            },
            fontSize: 10,
            fontWeight: 'bold',
          },
        },
        {
          name: 'Worst',
          type: 'scatter',
          symbol: 'circle',
          symbolSize: 8,
          data: [[worst, 0]],
          itemStyle: { color: '#ef4444' },
          label: {
            show: true,
            position: 'bottom',
            formatter: 'Worst',
            fontSize: 9,
          },
        },
        {
          name: 'Best',
          type: 'scatter',
          symbol: 'circle',
          symbolSize: 8,
          data: [[best, 0]],
          itemStyle: { color: '#10b981' },
          label: {
            show: true,
            position: 'bottom',
            formatter: 'Best',
            fontSize: 9,
          },
        },
      ],
    }

    chart.setOption(option)
    const handleResize = () => chart.resize()
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.dispose()
    }
  }, [signal, theme])

  return <div ref={chartRef} className="h-[80px] w-full" />
}

function SignalCard({
  title,
  signal,
}: {
  title: string
  signal: BuySignal | null
}) {
  if (!signal) return null

  const winRateEdge = differenceOrNull(signal.win_rate_1y, signal.baseline_win_rate_1y)
  const returnEdge = differenceOrNull(signal.historical_return_1y, signal.baseline_return_1y)

  return (
    <Card className="bg-card/40 group hover:bg-card/50 relative overflow-hidden border-none shadow-xl backdrop-blur-md transition-all">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div className="flex items-center gap-2">
          <CardTitle className="text-muted-foreground text-sm font-bold tracking-widest uppercase">
            {title}
          </CardTitle>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <HelpCircle className="text-muted-foreground hover:text-primary h-4 w-4 cursor-help transition-colors" />
              </TooltipTrigger>
              <TooltipContent className="w-72 rounded-2xl p-4" side="right">
                <p className="text-foreground mb-3 text-xs font-bold tracking-wider uppercase">
                  단계 기준 (낙폭 백분위)
                </p>
                <div className="space-y-3">
                  {SIGNAL_GUIDE.map((g) => (
                    <div key={g.level} className="flex gap-3">
                      <div
                        className={cn('h-auto w-1.5 rounded-full', g.color)}
                      />
                      <div>
                        <p className="text-[11px] font-bold">{g.label}</p>
                        <p className="text-muted-foreground text-[10px] leading-tight">
                          {g.desc}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
        {SIGNAL_ICONS[signal.level]}
      </CardHeader>

      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <div>
              <p className="text-muted-foreground mb-1 text-[10px] font-bold uppercase">
                낙폭 위치
              </p>
              <span
                className="text-3xl font-black tracking-tighter"
                style={{ color: signal.color }}
              >
                {signal.label}
              </span>
            </div>
            <div className="space-y-1 text-right">
              <p className="text-muted-foreground text-[10px] font-bold uppercase">
                낙폭 백분위
              </p>
              <Badge
                variant="secondary"
                className="py-0 text-sm font-black tabular-nums"
              >
                {signal.score}
                <span className="ml-0.5 text-[10px] opacity-50">/100</span>
              </Badge>
            </div>
          </div>

          <div className="bg-muted/50 flex h-4 w-full overflow-hidden rounded-full p-1">
            {[1, 2, 3, 4, 5].map((l) => (
              <div
                key={l}
                className={cn(
                  'mx-0.5 h-full flex-1 rounded-sm transition-all duration-700',
                  l <= signal.level ? '' : 'opacity-5'
                )}
                style={{
                  backgroundColor: l <= signal.level ? signal.color : undefined,
                }}
              />
            ))}
          </div>
          <p className="text-muted-foreground border-primary/30 border-l-2 pl-3 text-sm leading-snug font-medium italic">
            {signal.description}
          </p>
        </div>

        <div className="space-y-4 pt-2">
          <div className="flex items-center justify-between">
            <div className="text-muted-foreground flex items-center gap-2 text-[11px] font-bold tracking-widest uppercase">
              <BarChart2 className="text-primary h-3.5 w-3.5" />
              비슷한 낙폭이었던 날의 1년 뒤
            </div>
            <Badge
              variant="outline"
              className="border-muted-foreground/20 text-[9px] font-bold"
            >
              표본 {signal.sample_size}개
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <TooltipProvider>
              {/* Win Rate Card */}
              <Card className="bg-muted/20 border-border/50 group/card rounded-2xl border">
                <CardHeader className="space-y-2 p-4 pb-2">
                  <CardTitle className="text-muted-foreground text-[10px] font-bold uppercase">
                    1년 뒤 오른 비율
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 p-4 pt-0">
                  <div className="flex items-baseline gap-1.5">
                    <p className="text-2xl font-black text-emerald-500 tabular-nums">
                      {signal.win_rate_1y !== null
                        ? formatPercent(signal.win_rate_1y)
                        : '-'}
                    </p>
                    {winRateEdge !== null && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Badge
                            variant={winRateEdge >= 0 ? 'success' : 'destructive'}
                            className="px-1.5 py-0 text-[9px] font-bold"
                          >
                            {winRateEdge >= 0 ? '+' : ''}
                            {formatPercent(winRateEdge)}
                          </Badge>
                        </TooltipTrigger>
                        <TooltipContent>
                          전체 기간 평균(
                          {formatPercent(signal.baseline_win_rate_1y ?? null)})과의
                          차이
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  {winRateEdge !== null && (
                    <p className="text-muted-foreground text-[9px] font-medium leading-tight">
                      전체 기간 평균보다{' '}
                      <span className="text-foreground font-bold">
                        {formatPercent(Math.abs(winRateEdge))}
                      </span>{' '}
                      {winRateEdge >= 0 ? '높음' : '낮음'}
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Return Card */}
              <Card className="bg-primary/5 border-primary/10 rounded-2xl border">
                <CardHeader className="space-y-2 p-4 pb-2">
                  <CardTitle className="text-primary text-[10px] font-bold uppercase">
                    1년 뒤 평균 수익률
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 p-4 pt-0">
                  <div className="flex items-baseline gap-1.5">
                    <p className="text-primary text-2xl font-black tabular-nums">
                      {signal.historical_return_1y !== null
                        ? `${signal.historical_return_1y > 0 ? '+' : ''}${formatPercent(signal.historical_return_1y)}`
                        : '-'}
                    </p>
                    {returnEdge !== null && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Badge
                            variant={returnEdge >= 0 ? 'success' : 'destructive'}
                            className="bg-primary/10 text-primary border-none px-1.5 py-0 text-[9px] font-bold"
                          >
                            {returnEdge >= 0 ? '+' : ''}
                            {formatPercent(returnEdge)}
                          </Badge>
                        </TooltipTrigger>
                        <TooltipContent>
                          전체 기간 평균(
                          {formatPercent(signal.baseline_return_1y ?? null)})과의
                          차이
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  {returnEdge !== null && (
                    <p className="text-muted-foreground text-[9px] font-medium leading-tight">
                      전체 기간 평균보다{' '}
                      <span className="text-foreground font-bold">
                        {formatPercent(Math.abs(returnEdge))}
                      </span>{' '}
                      {returnEdge >= 0 ? '높음' : '낮음'}
                    </p>
                  )}
                </CardContent>
              </Card>
            </TooltipProvider>
          </div>

          {signal.historical_return_1y !== null && (
            <div className="space-y-1 px-1 pt-2">
              <p className="text-muted-foreground text-center text-[10px] font-bold uppercase">
                1년 뒤 수익률 분포
              </p>
              <DistributionChart signal={signal} />
            </div>
          )}
        </div>

        <div className="bg-muted/30 text-muted-foreground border-border/20 flex items-start gap-2 rounded-xl border p-3 text-[10px] leading-relaxed font-medium">
          <MousePointerClick className="text-primary mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {(signal.sample_size ?? 0) > 0
              ? `지금과 낙폭이 ±2%p 안으로 비슷했던 날 가운데, 서로 20거래일 이상 떨어진 ${signal.sample_size}개 사례의 1년 뒤 결과입니다. 차이는 전체 기간 평균과 비교한 값입니다.`
              : '지금과 낙폭이 ±2%p 안으로 비슷했던 날 중 1년 뒤 가격까지 있는 사례가 없어 비교하지 않습니다.'}
          </span>
        </div>
      </CardContent>
    </Card>
  )
}

interface BuySignalPanelProps {
  signals: RawApiResponse['buy_signal']
  summary?: RawApiResponse['summary']
}

function ActionableVerdictBanner({
  signal,
  basisLabel,
  sortino,
}: {
  signal: BuySignal | null
  basisLabel: string
  sortino?: number
}) {
  if (!signal) return null

  const getVerdictDetails = (level: number) => {
    switch (level) {
      case 5:
        return {
          rating: '5단계 중 5단계',
          title: '과거 낙폭 기준 상위 5%의 깊은 하락',
          badgeBg: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
          gradientBg:
            'from-purple-950/80 via-slate-900 to-slate-950 border-purple-500/50',
          actionText: '현재 낙폭은 과거 거래일의 95% 이상보다 깊습니다.',
        }
      case 4:
        return {
          rating: '5단계 중 4단계',
          title: '과거 낙폭 기준 상위 5~15%의 하락',
          badgeBg: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
          gradientBg:
            'from-blue-950/80 via-slate-900 to-slate-950 border-blue-500/50',
          actionText: '현재 낙폭은 과거 거래일의 85~95%보다 깊습니다.',
        }
      case 3:
        return {
          rating: '5단계 중 3단계',
          title: '과거 낙폭 기준 상위 15~40%의 조정',
          badgeBg: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
          gradientBg:
            'from-sky-950/70 via-slate-900 to-slate-950 border-sky-500/40',
          actionText: '현재 낙폭은 과거 거래일의 60~85%보다 깊습니다.',
        }
      case 2:
        return {
          rating: '5단계 중 2단계',
          title: '과거 낙폭 기준 일상적인 변동 범위',
          badgeBg: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
          gradientBg:
            'from-amber-950/50 via-slate-900 to-slate-950 border-amber-500/30',
          actionText: '현재 낙폭은 과거 거래일의 20~60%보다 깊습니다.',
        }
      default:
        return {
          rating: '5단계 중 1단계',
          title: '전고점에 가까운 구간',
          badgeBg: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
          gradientBg:
            'from-rose-950/80 via-slate-900 to-slate-950 border-rose-500/50',
          actionText: '현재 낙폭이 과거 거래일의 80% 이상보다 얕습니다.',
        }
    }
  }

  const primarySignal = signal
  const v = getVerdictDetails(primarySignal.level)
  const winRate =
    primarySignal.win_rate_1y !== null
      ? formatPercent(primarySignal.win_rate_1y)
      : null
  const return1y =
    primarySignal.historical_return_1y !== null
      ? formatPercent(primarySignal.historical_return_1y)
      : null

  return (
    <div
      className={cn(
        'relative mb-6 overflow-hidden rounded-2xl border p-5 shadow-2xl transition-all bg-gradient-to-r',
        v.gradientBg
      )}
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={cn('px-2.5 py-0.5 text-xs font-black tracking-wider uppercase', v.badgeBg)}
            >
              {basisLabel} 낙폭 위치: {v.rating}
            </Badge>
            <Badge
              variant="secondary"
              className="bg-slate-800/90 font-mono text-xs text-slate-200"
            >
              낙폭 백분위 {primarySignal.score}
            </Badge>
          </div>
          <h2 className="text-xl font-black tracking-tight text-white md:text-2xl">
            {v.title}
          </h2>
          <p className="text-xs font-medium text-slate-300 md:text-sm">
            {v.actionText}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2 sm:gap-3">
          {winRate !== null && (
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/90 px-3.5 py-2 text-center">
              <span className="block text-[10px] font-bold uppercase text-slate-400">
                1년 뒤 오른 비율
              </span>
              <span className="text-lg font-black tabular-nums text-emerald-400">
                {winRate}
              </span>
            </div>
          )}
          {return1y !== null && (
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/90 px-3.5 py-2 text-center">
              <span className="block text-[10px] font-bold uppercase text-slate-400">
                1년 뒤 평균 수익률
              </span>
              <span className="text-lg font-black tabular-nums text-sky-400">
                {primarySignal.historical_return_1y !== null && primarySignal.historical_return_1y > 0 ? '+' : ''}
                {return1y}
              </span>
            </div>
          )}
          {sortino !== undefined && (
            <div className="rounded-xl border border-slate-700/60 bg-slate-900/90 px-3.5 py-2 text-center">
              <span className="block text-[10px] font-bold uppercase text-slate-400">
                소티노 비율
              </span>
              <span className="text-lg font-black tabular-nums text-amber-400">
                {sortino.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function BuySignalPanel({ signals, summary }: BuySignalPanelProps) {
  const primarySignal = signals.krw || signals.usd
  const primaryBasisLabel = signals.krw ? '원화 기준' : '달러 기준'
  const primarySortino = summary?.krw.sortino_ratio ?? summary?.usd?.sortino_ratio

  return (
    <div className="space-y-6">
      <ActionableVerdictBanner signal={primarySignal} basisLabel={primaryBasisLabel} sortino={primarySortino} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SignalCard title="달러 기준" signal={signals.usd} />
        <SignalCard title="원화 기준" signal={signals.krw} />
      </div>
    </div>
  )
}
