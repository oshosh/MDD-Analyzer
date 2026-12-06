'use client'

import { useEffect, useRef, useMemo } from 'react'
import * as echarts from 'echarts'
import { Card, CardContent, CardHeader, CardTitle } from '@shared/ui/card'
import { Badge } from '@shared/ui/badge'
import { formatPercent } from '@shared/lib/format'
import { useAtomValue } from 'jotai'
import { themeAtom } from '@shared/lib/theme'
import { Activity } from 'lucide-react'
import { cn } from '@shared/lib/utils'

interface NormalDistributionChartProps {
  drawdowns: number[]
  currentDrawdown: number
  title?: string
}

function calculateMeanAndStdDev(data: number[]) {
  if (data.length === 0) return { mean: 0, stdDev: 0.05 }
  const mean = data.reduce((sum, v) => sum + v, 0) / data.length
  const variance =
    data.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (data.length - 1 || 1)
  const stdDev = Math.sqrt(variance) || 0.05
  return { mean, stdDev }
}

function normalPdf(x: number, mean: number, stdDev: number) {
  const coefficient = 1 / (stdDev * Math.sqrt(2 * Math.PI))
  const exponent = -Math.pow(x - mean, 2) / (2 * Math.pow(stdDev, 2))
  return coefficient * Math.exp(exponent)
}

export default function NormalDistributionChart({
  drawdowns,
  currentDrawdown,
  title = '과거 낙폭 정규분포(Bell Curve) 상 현재 위치',
}: NormalDistributionChartProps) {
  const chartRef = useRef<HTMLDivElement>(null)
  const theme = useAtomValue(themeAtom)

  const { mean, stdDev } = useMemo(() => calculateMeanAndStdDev(drawdowns), [drawdowns])

  const zScore = useMemo(() => {
    if (stdDev === 0) return 0
    return (currentDrawdown - mean) / stdDev
  }, [currentDrawdown, mean, stdDev])

  const percentile = useMemo(() => {
    if (drawdowns.length === 0) return 0
    const deeperCount = drawdowns.filter((v) => v <= currentDrawdown).length
    return (deeperCount / drawdowns.length) * 100
  }, [drawdowns, currentDrawdown])

  const statusBadge = useMemo(() => {
    if (percentile <= 20) {
      return {
        label: '깊은 하락',
        classNames: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
      }
    }
    if (percentile <= 65) {
      return {
        label: '보통 범위',
        classNames: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
      }
    }
    return {
      label: '고점 부근',
      classNames: 'border-rose-500/40 bg-rose-500/10 text-rose-400',
    }
  }, [percentile])

  useEffect(() => {
    if (!chartRef.current || drawdowns.length === 0) return

    const chart = echarts.init(
      chartRef.current,
      theme === 'dark' ? 'dark' : undefined
    )

    const minX = Math.min(mean - 3.5 * stdDev, currentDrawdown - 0.05)
    const maxX = Math.max(mean + 3.5 * stdDev, 0.05)

    const pointsCount = 80
    const step = (maxX - minX) / pointsCount
    const pdfData: [number, number][] = []

    for (let i = 0; i <= pointsCount; i++) {
      const x = minX + i * step
      const y = normalPdf(x, mean, stdDev)
      pdfData.push([x * 100, y])
    }

    const currentY = normalPdf(currentDrawdown, mean, stdDev)

    // markArea 영역 기준선 계산 (하위 25% 하락선, 상위 25% 전고점선)
    const buyZoneEnd = (mean - 0.67 * stdDev) * 100
    const overheatZoneStart = (mean + 0.67 * stdDev) * 100

    const option: echarts.EChartsOption = {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const p = (Array.isArray(params) ? params[0] : params) as {
            data: [number, number]
          }
          if (!p || !p.data) return ''
          return `낙폭 구간: <b>${p.data[0].toFixed(1)}%</b><br/>확률밀도: <b>${p.data[1].toFixed(2)}</b>`
        },
      },
      grid: { top: 35, bottom: 35, left: 45, right: 30 },
      xAxis: {
        type: 'value',
        name: '낙폭 (%)',
        nameLocation: 'middle',
        nameGap: 22,
        axisLabel: {
          formatter: '{value}%',
          fontSize: 10,
        },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        show: false,
      },
      series: [
        {
          name: '정규분포 확률밀도 (Bell Curve)',
          type: 'line',
          smooth: true,
          data: pdfData,
          symbol: 'none',
          lineStyle: { color: '#3b82f6', width: 2.5 },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(59, 130, 246, 0.35)' },
              { offset: 1, color: 'rgba(59, 130, 246, 0.02)' },
            ]),
          },
          markArea: {
            silent: true,
            data: [
              [
                {
                  name: '깊은 하락',
                  xAxis: minX * 100,
                  itemStyle: { color: 'rgba(16, 185, 129, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideTopLeft',
                    color: '#10b981',
                    fontSize: 10,
                    fontWeight: 'bold',
                  },
                },
                { xAxis: buyZoneEnd },
              ],
              [
                {
                  name: '보통 범위',
                  xAxis: buyZoneEnd,
                  itemStyle: { color: 'rgba(59, 130, 246, 0.03)' },
                  label: {
                    show: true,
                    position: 'insideTop',
                    color: '#3b82f6',
                    fontSize: 10,
                    fontWeight: 'bold',
                  },
                },
                { xAxis: overheatZoneStart },
              ],
              [
                {
                  name: '고점 부근',
                  xAxis: overheatZoneStart,
                  itemStyle: { color: 'rgba(239, 68, 68, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideTopRight',
                    color: '#ef4444',
                    fontSize: 10,
                    fontWeight: 'bold',
                  },
                },
                { xAxis: maxX * 100 },
              ],
            ],
          },
          markLine: {
            symbol: ['none', 'none'],
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: `현재 위치: ${(currentDrawdown * 100).toFixed(1)}%`,
              fontSize: 11,
              fontWeight: 'bold',
              color: '#ef4444',
            },
            lineStyle: {
              color: '#ef4444',
              width: 2,
              type: 'dashed',
            },
            data: [{ xAxis: currentDrawdown * 100 }],
          },
          markPoint: {
            symbol: 'pin',
            symbolSize: 34,
            data: [
              {
                name: '현재 위치',
                coord: [currentDrawdown * 100, currentY],
                itemStyle: { color: '#ef4444' },
                label: {
                  show: true,
                  formatter: '현재',
                  fontSize: 9,
                  fontWeight: 'bold',
                  color: '#fff',
                },
              },
            ],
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
  }, [drawdowns, currentDrawdown, mean, stdDev, theme])

  return (
    <Card className="bg-card/40 border-none shadow-md backdrop-blur-sm">
      <CardHeader className="p-4 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-muted-foreground flex items-center gap-2 text-xs font-bold uppercase">
            <Activity className="text-primary h-4 w-4" />
            {title}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={cn('px-2.5 py-0.5 text-xs font-black', statusBadge.classNames)}>
              {statusBadge.label}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[10px]">
              백분위 {percentile.toFixed(1)}% · Z {zScore.toFixed(2)}σ
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-3 space-y-3">
        <div ref={chartRef} className="h-[190px] w-full" />
        
        <p className="text-muted-foreground text-center text-[11px] font-medium leading-relaxed">
          현재 낙폭<strong className="text-destructive font-bold ml-1">{formatPercent(currentDrawdown)}</strong>. 과거 거래일의{' '}
          <strong className="text-foreground font-bold">{percentile.toFixed(1)}%</strong>가 지금과 같거나 더 깊었습니다.
        </p>

        <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-[11px] leading-relaxed text-muted-foreground">
          <div>
            곡선은 과거 낙폭을 정규분포로 근사한 모양입니다. 왼쪽일수록 과거에 드물었던 깊은 하락이고, 오른쪽일수록
            전고점에 가깝습니다. 세로선이 현재 낙폭입니다.
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
