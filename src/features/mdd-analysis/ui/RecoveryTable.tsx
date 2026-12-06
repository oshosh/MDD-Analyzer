'use client'

import { useMemo } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import DataTable from '@shared/table/DataTable'
import { Card, CardContent, CardHeader, CardTitle } from '@shared/ui/card'
import { Badge } from '@shared/ui/badge'
import { Progress } from '@shared/ui/progress'
import { Alert, AlertDescription } from '@shared/ui/alert'
import { formatPercent } from '@shared/lib/format'
import type { IntervalType } from '@entities/instrument'
import type { RecoveryRow } from '@entities/mdd'
import { cn } from '@shared/lib/utils'
import { Zap, Target, AlertTriangle, Flame, Info } from 'lucide-react'

interface RecoveryTableProps {
  title: string
  rows: RecoveryRow[] | null
  interval: IntervalType
  currentDrawdown: number
}

// Thresholds for drawdown analysis
const CRITICAL_DRAWDOWN_THRESHOLD = -70
const SEVERE_DRAWDOWN_THRESHOLD = -50
const MODERATE_DRAWDOWN_THRESHOLD = -20
const CURRENT_POSITION_TOLERANCE = 0.025

function intervalLabel(interval: IntervalType): string {
  if (interval === '1w') return '(주봉x5일 환산)'
  if (interval === '1m') return '(월봉x21일 환산)'
  return ''
}

export default function RecoveryTable({
  title,
  rows,
  interval,
  currentDrawdown,
}: RecoveryTableProps) {
  const label = intervalLabel(interval)
  const data = rows ?? []

  const columns = useMemo<ColumnDef<RecoveryRow>[]>(
    () => [
      {
        accessorKey: 'range_label',
        header: '낙폭 기준',
        size: 140,
        meta: { className: 'center' },
        cell: ({ row }) => {
          const levelPercent = parseInt(
            row.original.range_label.replace('%', '')
          )
          const level = levelPercent / 100
          const isCurrent = Math.abs(currentDrawdown - level) < CURRENT_POSITION_TOLERANCE

          // NAMED CONDITIONS for Badge variant, className, and icon
          const isCriticalDrawdown = levelPercent <= CRITICAL_DRAWDOWN_THRESHOLD
          const isSevereDrawdown = levelPercent <= SEVERE_DRAWDOWN_THRESHOLD
          const isModerateDrawdown = levelPercent <= MODERATE_DRAWDOWN_THRESHOLD

          return (
            <div className="relative flex items-center justify-center gap-2">
              {isCurrent && (
                <div className="absolute -left-2 flex items-center">
                  <div className="h-1.5 w-1.5 animate-ping rounded-full bg-emerald-500" />
                </div>
              )}
              <Badge
                variant={
                  isCriticalDrawdown
                    ? 'destructive'
                    : isSevereDrawdown
                      ? 'default'
                      : 'outline'
                }
                className={cn(
                  'gap-1 px-2 font-bold',
                  isCriticalDrawdown
                    ? 'border-none bg-orange-500 hover:bg-orange-600'
                    : isSevereDrawdown
                      ? 'border-none bg-purple-600 hover:bg-purple-700'
                      : isModerateDrawdown
                        ? 'border-blue-200 bg-blue-50 text-blue-600'
                        : ''
                )}
              >
                {isCriticalDrawdown ? (
                  <Flame className="h-3 w-3" />
                ) : isSevereDrawdown ? (
                  <Zap className="h-3 w-3" />
                ) : isModerateDrawdown ? (
                  <Target className="h-3 w-3" />
                ) : null}
                {row.original.range_label} 이내
              </Badge>
            </div>
          )
        },
      },
      {
        accessorKey: 'recovery_rate',
        header: '구간 체류 비중',
        size: 140,
        meta: { className: 'number' },
        cell: ({ row }) => {
          const value = row.original.recovery_rate
          const level = parseInt(row.original.range_label.replace('%', ''))

          // NAMED CONDITIONS for Progress bar color
          const isCriticalDrawdown = level <= CRITICAL_DRAWDOWN_THRESHOLD
          const isSevereDrawdown = level <= SEVERE_DRAWDOWN_THRESHOLD
          const isModerateDrawdown = level <= MODERATE_DRAWDOWN_THRESHOLD

          return (
            <div className="ml-auto flex w-full max-w-[100px] flex-col items-end gap-1.5">
              <span
                className={cn(
                  'text-[11px] font-bold tabular-nums',
                  isCriticalDrawdown ? 'text-orange-600' : 'text-muted-foreground'
                )}
              >
                {formatPercent(value)}
              </span>
              <Progress
                value={value * 100}
                className={cn(
                  'h-1',
                  isCriticalDrawdown
                    ? '[&>div]:bg-orange-500'
                    : isSevereDrawdown
                      ? '[&>div]:bg-purple-500'
                      : isModerateDrawdown
                        ? '[&>div]:bg-blue-500'
                        : ''
                )}
              />
            </div>
          )
        },
      },
      {
        id: 'condition_days',
        header: `누적 체류일 ${label}`,
        size: 180,
        meta: { className: 'number' },
        cell: ({ row }) => (
          <span className="text-muted-foreground text-[11px] font-medium tabular-nums">
            {row.original.condition_days.toLocaleString('ko-KR')}일
          </span>
        ),
      },
    ],
    [label, currentDrawdown]
  )

  return (
    <Card className="bg-card/40 relative overflow-hidden border-none shadow-xl backdrop-blur-md">
      <div className="absolute top-0 left-0 h-1 w-full bg-gradient-to-r from-blue-500 via-purple-500 to-orange-500 opacity-50" />
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base font-black tracking-tight">
            {title}
          </CardTitle>
          <Badge
            variant="secondary"
            className="h-5 gap-1 py-0 text-[10px] font-bold"
          >
            <AlertTriangle className="h-3 w-3 text-amber-500" />
            초정밀 리스크 분석
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <DataTable
          data={data}
          columns={columns}
          maxHeight={600}
          emptyMessage={'데이터 없음'}
          stickyFirstColumn
          getRowClassName={(row) => {
            const level = parseInt(row.range_label.replace('%', '')) / 100
            return Math.abs(currentDrawdown - level) < CURRENT_POSITION_TOLERANCE
              ? 'bg-emerald-500/5 dark:bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20'
              : ''
          }}
        />

        <Alert variant="info" className="bg-muted/30 border-none">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-[10px] leading-relaxed">
            <span className="text-foreground font-bold">구간 체류 비중</span>은
            전체 거래일 중 낙폭이 그 기준 이내였던 날의 비율입니다. 강조된 행이
            현재 낙폭 위치입니다.
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  )
}
