'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, ArrowRight, ChevronDown, ChevronUp, Loader2, Sparkles, TrendingDown } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@shared/ui/card'
import { Button } from '@shared/ui/button'
import type { DrawdownCycle } from '@entities/mdd'
import {
  getAiCycleAnalysisAction,
  getCycleMarketContextsAction,
  listGeminiModelsAction,
  type GeminiModelList,
} from '../actions/actions'
import type { AiCycleAnalysisResult } from '../lib/aiCycleService'
import type { GeminiModelOption } from '../lib/geminiClient'
import type { CycleMarketContext } from '../lib/marketContext'
import {
  readStoredGeminiApiKey,
  readStoredGeminiModel,
  storeGeminiApiKey,
  storeGeminiModel,
} from '../model/geminiKeyStorage'
import { GeminiApiKeyInput } from './GeminiApiKeyInput'
import { GeminiModelSelector } from './GeminiModelSelector'
import { CycleAnalysisResultView } from './CycleAnalysisResultView'
import { CycleMarketContextView } from './CycleMarketContextView'

const VISIBLE_CYCLE_COUNT = 3

/** 전에 고른 모델이 목록에 있으면 그것을, 없으면 기본 모델을 쓴다. */
function resolveSelectedModel(modelList: GeminiModelList): string | null {
  const storedModel = readStoredGeminiModel()
  return modelList.models.some((m) => m.id === storedModel) ? storedModel : modelList.defaultModelId
}

function cycleKey(cycle: Pick<DrawdownCycle, 'peakDate' | 'troughDate'>): string {
  return `${cycle.peakDate}-${cycle.troughDate}`
}

type MarketContextState =
  | { status: 'loading' }
  | { status: 'ready'; contexts: Record<string, CycleMarketContext> }
  | { status: 'error' }

type ModelListState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; models: GeminiModelOption[] }
  | { status: 'error'; message: string }

interface DrawdownCycleTimelineProps {
  cycles: DrawdownCycle[]
  symbol: string
  symbolName?: string
  interval: string
}

function formatPrice(price: number): string {
  if (price >= 1_000_000) {
    return `₩${(price / 10_000).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}만`
  }
  if (price >= 100) {
    return `₩${price.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}`
  }
  return `₩${price.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
}

function formatDateShort(dateStr: string): string {
  const d = new Date(dateStr)
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}`
}

function getDrawdownColor(dd: number): string {
  if (dd <= -0.8) return 'text-red-500 font-black'
  if (dd <= -0.6) return 'text-orange-500 font-bold'
  if (dd <= -0.4) return 'text-amber-500 font-bold'
  return 'text-yellow-500 font-semibold'
}

function getDrawdownBg(dd: number): string {
  if (dd <= -0.8) return 'bg-red-500/10 border-red-500/30'
  if (dd <= -0.6) return 'bg-orange-500/10 border-orange-500/30'
  if (dd <= -0.4) return 'bg-amber-500/10 border-amber-500/30'
  return 'bg-yellow-500/10 border-yellow-500/30'
}

export default function DrawdownCycleTimeline({ cycles, symbol, symbolName, interval }: DrawdownCycleTimelineProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [isExpanded, setIsExpanded] = useState(false)
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [modelList, setModelList] = useState<ModelListState>({ status: 'idle' })
  const [selectedModel, setSelectedModel] = useState<string | null>(null)
  const [isConnectOpen, setIsConnectOpen] = useState(false)
  // 키가 없을 때 "원인 찾기"를 누른 구간. 연결이 끝나면 바로 분석한다.
  const [queuedCycleKey, setQueuedCycleKey] = useState<string | null>(null)
  const [marketContexts, setMarketContexts] = useState<MarketContextState>({ status: 'loading' })
  // 결과는 종목·모델·구간별로 보관해 같은 구간을 다시 검색하지 않는다 (검색 횟수가 사용자 사용량이 된다).
  const [aiResults, setAiResults] = useState<Record<string, AiCycleAnalysisResult>>({})
  const [pendingAiKeys, setPendingAiKeys] = useState<string[]>([])
  const [showPromptMap, setShowPromptMap] = useState<Record<string, boolean>>({})
  const connectPanelRef = useRef<HTMLDivElement>(null)

  const geminiModel = apiKey !== null && modelList.status === 'ready' ? selectedModel : null
  const safeCycles = cycles ?? []
  const allCycleKeys = safeCycles.map(cycleKey).join(',')

  function aiResultKey(model: string, cycle: Pick<DrawdownCycle, 'peakDate' | 'troughDate'>): string {
    return `${symbol}|${model}|${cycleKey(cycle)}`
  }

  function togglePrompt(key: string) {
    setShowPromptMap((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  async function analyzeCycle(cycle: DrawdownCycle, key: string, model: string) {
    const resultKey = aiResultKey(model, cycle)
    setPendingAiKeys((prev) => [...prev, resultKey])
    setAiResults((prev) => {
      const next = { ...prev }
      delete next[resultKey]
      return next
    })
    try {
      const result = await getAiCycleAnalysisAction({
        symbol,
        symbolName,
        peakDate: cycle.peakDate,
        troughDate: cycle.troughDate,
        drawdown: cycle.drawdown,
        isCurrent: cycle.isCurrent,
        marketContext: marketContexts.status === 'ready' ? (marketContexts.contexts[cycleKey(cycle)] ?? null) : null,
        gemini: { apiKey: key, model },
      })
      setAiResults((prev) => ({ ...prev, [resultKey]: result }))
    } catch (error) {
      console.error('[DrawdownCycleTimeline] Gemini 요약 요청 실패:', error)
    } finally {
      setPendingAiKeys((prev) => prev.filter((k) => k !== resultKey))
    }
  }

  function openConnectPanel() {
    setIsConnectOpen(true)
    requestAnimationFrame(() => connectPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }

  function handleFindCause(cycle: DrawdownCycle) {
    if (apiKey !== null && geminiModel !== null) {
      void analyzeCycle(cycle, apiKey, geminiModel)
      return
    }
    setQueuedCycleKey(cycleKey(cycle))
    openConnectPanel()
  }

  function handleConnected(nextKey: string, nextModelList: GeminiModelList) {
    storeGeminiApiKey(nextKey)
    setApiKey(nextKey)
    const model = resolveSelectedModel(nextModelList)
    setSelectedModel(model)
    setModelList({ status: 'ready', models: nextModelList.models })
    setIsConnectOpen(false)

    const queuedCycle = safeCycles.find((c) => cycleKey(c) === queuedCycleKey)
    setQueuedCycleKey(null)
    if (queuedCycle && model) void analyzeCycle(queuedCycle, nextKey, model)
  }

  function handleDisconnect() {
    storeGeminiApiKey(null)
    setApiKey(null)
    setModelList({ status: 'idle' })
    setSelectedModel(null)
  }

  function handleModelChange(model: string) {
    storeGeminiModel(model)
    setSelectedModel(model)
  }

  // 🚨 React 규칙: 모든 훅은 early return 전에 최상단에 위치해야 합니다.
  // 저장된 키가 있으면 모델 목록부터 받아 온다. 새로 연결한 키는 입력란에서 이미 확인했으므로 여기서 다시 부르지 않는다.
  useEffect(() => {
    const storedKey = readStoredGeminiApiKey()
    setApiKey(storedKey)
    if (storedKey === null) return
    let isActive = true
    setModelList({ status: 'loading' })
    listGeminiModelsAction(storedKey)
      .then((result) => {
        if (!isActive) return
        if (result.ok) {
          setSelectedModel(resolveSelectedModel(result.value))
          setModelList({ status: 'ready', models: result.value.models })
        } else {
          setModelList({ status: 'error', message: result.error.message })
        }
      })
      .catch(() => {
        if (isActive) setModelList({ status: 'error', message: 'Gemini 모델 목록을 불러오지 못했습니다.' })
      })
    return () => {
      isActive = false
    }
  }, [])

  // 같은 기간 지수·환율 비교 (AI 없음, 키가 없어도 표시)
  useEffect(() => {
    if (safeCycles.length < 2) return
    let isActive = true
    setMarketContexts({ status: 'loading' })
    getCycleMarketContextsAction({
      symbol,
      periods: safeCycles.map((c) => ({ peakDate: c.peakDate, troughDate: c.troughDate })),
    })
      .then((contexts) => {
        if (isActive) setMarketContexts({ status: 'ready', contexts })
      })
      .catch((error: unknown) => {
        console.error('[DrawdownCycleTimeline] 시장 비교 수치 요청 실패:', error)
        if (isActive) setMarketContexts({ status: 'error' })
      })
    return () => {
      isActive = false
    }
    // 구간 목록이 실제로 바뀔 때만 다시 계산한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, allCycleKeys])

  // 주요 하락 사이클이 2개 미만이면 안전하게 return null
  if (!cycles || cycles.length < 2) return null

  const visibleCycles = isExpanded ? cycles : cycles.slice(-Math.min(VISIBLE_CYCLE_COUNT, cycles.length))
  const firstVisibleNumber = isExpanded ? 1 : cycles.length - visibleCycles.length + 1
  const currentCycle = cycles.find((c) => c.isCurrent)
  const pastCycles = cycles.filter((c) => !c.isCurrent)
  const recommendedStartDate = currentCycle
    ? currentCycle.peakDate
    : pastCycles.length > 0
      ? pastCycles[pastCycles.length - 1].troughDate
      : null

  function handleReanalyze(startDate: string) {
    const params = new URLSearchParams(searchParams.toString())
    params.set('symbol', symbol)
    params.set('from', startDate)
    params.set('interval', interval)
    router.push(`/?${params.toString()}`)
  }

  return (
    <Card className="border-amber-500/30 bg-amber-500/5 shadow-md dark:border-amber-500/20 dark:bg-amber-950/20">
      <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <CardTitle className="flex items-center gap-2 text-base font-bold">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />
            <span>
              이 종목은 <span className="text-amber-500">{cycles.length}번</span>의 대규모 하락(-40% 이상)을 경험했습니다
            </span>
          </CardTitle>
          <p className="pl-7 text-xs text-muted-foreground">직전 고점 대비 -40% 이하로 떨어졌던 구간을 가격 데이터에서 자동으로 찾았습니다.</p>
        </div>

        {apiKey === null ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => (isConnectOpen ? setIsConnectOpen(false) : openConnectPanel())}
            className="h-8 shrink-0 self-start border-purple-500/40 text-xs font-bold text-purple-700 hover:bg-purple-500/10 dark:text-purple-300"
          >
            <Sparkles className="mr-1 h-3.5 w-3.5" />
            AI 원인 분석 켜기
          </Button>
        ) : (
          <div className="flex shrink-0 flex-col items-start gap-1.5 self-start sm:items-end">
            {modelList.status === 'ready' && (
              <GeminiModelSelector models={modelList.models} selectedModel={selectedModel} onModelChange={handleModelChange} />
            )}
            {modelList.status === 'loading' && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Gemini 모델 목록을 불러오는 중…
              </span>
            )}
            <GeminiApiKeyInput
              apiKey={apiKey}
              modelCount={modelList.status === 'ready' ? modelList.models.length : null}
              onConnected={handleConnected}
              onDisconnect={handleDisconnect}
            />
          </div>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {modelList.status === 'error' && (
          <p className="rounded-lg border border-red-500/30 bg-red-500/5 p-2 text-xs font-semibold break-all text-red-700 dark:text-red-400">
            {modelList.message}
          </p>
        )}

        {/* Gemini 연결 안내: 사용자 본인 키 (운영자 키를 쓰지 않는다) */}
        {apiKey === null && isConnectOpen && (
          <div
            ref={connectPanelRef}
            className="flex flex-col gap-3 rounded-xl border border-purple-500/30 bg-purple-500/5 p-4 dark:bg-purple-950/20"
          >
            <div className="flex flex-col gap-1">
              <span className="text-sm font-bold text-purple-800 dark:text-purple-200">Gemini 연결하기</span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                본인의 Gemini API 키를 연결하면 구간마다 &quot;Gemini로 원인 찾기&quot;로 당시 사건을 Google 검색해 정리해
                드립니다. 키는 이 브라우저에만 저장되고, 사용량은 키를 만든 본인 계정에 집계됩니다.
              </span>
            </div>
            <GeminiApiKeyInput
              apiKey={null}
              modelCount={null}
              onConnected={handleConnected}
              onDisconnect={handleDisconnect}
              autoFocus
            />
          </div>
        )}

        <div className="flex flex-col gap-3">
          {visibleCycles.map((cycle, idx) => {
            const key = cycleKey(cycle)
            const resultKey = geminiModel ? aiResultKey(geminiModel, cycle) : null
            const context = marketContexts.status === 'ready' ? marketContexts.contexts[key] : undefined

            return (
              <div
                key={key}
                className={`flex flex-col gap-3 rounded-xl border p-4 ${getDrawdownBg(cycle.drawdown)} ${cycle.isCurrent ? 'ring-2 ring-amber-500/40' : ''}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b pb-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white">
                      {firstVisibleNumber + idx}
                    </span>
                    <span className="font-bold">
                      {formatDateShort(cycle.peakDate)} → {cycle.isCurrent ? '현재' : formatDateShort(cycle.troughDate)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatPrice(cycle.peakPrice)} → {formatPrice(cycle.troughPrice)}
                    </span>
                    {cycle.isCurrent && (
                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-600">진행 중</span>
                    )}
                  </div>
                  <span className={`text-sm ${getDrawdownColor(cycle.drawdown)}`}>{(cycle.drawdown * 100).toFixed(1)}%</span>
                </div>

                <CycleMarketContextView context={context} isLoading={marketContexts.status === 'loading'} />

                <CycleAnalysisResultView
                  result={resultKey ? aiResults[resultKey] : undefined}
                  isLoading={resultKey !== null && pendingAiKeys.includes(resultKey)}
                  hasGeminiKey={apiKey !== null}
                  onFindCause={() => handleFindCause(cycle)}
                  isPromptOpen={!!showPromptMap[key]}
                  onTogglePrompt={() => togglePrompt(key)}
                />
              </div>
            )
          })}
        </div>

        {cycles.length > VISIBLE_CYCLE_COUNT && (
          <button
            type="button"
            className="flex items-center justify-center gap-1 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setIsExpanded((prev) => !prev)}
          >
            {isExpanded ? (
              <>
                접기 <ChevronUp className="h-3 w-3" />
              </>
            ) : (
              <>
                {cycles.length - VISIBLE_CYCLE_COUNT}개 더 보기 <ChevronDown className="h-3 w-3" />
              </>
            )}
          </button>
        )}

        {/* 최근 사이클 기준 재분석 추천 */}
        {recommendedStartDate && currentCycle && (
          <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 dark:bg-emerald-950/20">
            <div className="flex items-center gap-2 text-sm">
              <TrendingDown className="h-4 w-4 text-emerald-500" />
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">💡 최근 사이클 기준 재분석 추천</span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              과거 20년 전의 극단적 하락 이벤트(워크아웃 등)가 현재 분석을 왜곡할 수 있습니다. 최근 사이클(
              {formatDateShort(recommendedStartDate)}~) 기준으로 재분석하면 현재 상황에 훨씬 더 적합한 실질 리스크 판단이
              가능합니다.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="w-fit border-emerald-500/30 font-bold text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400"
              onClick={() => handleReanalyze(recommendedStartDate)}
            >
              {formatDateShort(recommendedStartDate)}부터 재분석
              <ArrowRight className="ml-1 h-3 w-3" />
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
