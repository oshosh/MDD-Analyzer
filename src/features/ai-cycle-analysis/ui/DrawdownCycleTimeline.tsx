'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  TrendingDown,
  Search,
  BarChart2,
  Info,
  Sparkles,
  Loader2,
} from 'lucide-react'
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

/** 전에 고른 모델이 목록에 있으면 그것을, 없으면 기본 모델을 쓴다. */
function resolveSelectedModel(modelList: GeminiModelList): string | null {
  const storedModel = readStoredGeminiModel()
  return modelList.models.some((m) => m.id === storedModel) ? storedModel : modelList.defaultModelId
}

const BLOCKING_ERROR_KINDS = new Set<string>(['invalid-key', 'permission', 'quota', 'model-not-found'])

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
  if (price >= 10_000) {
    return `₩${price.toLocaleString('ko-KR', { maximumFractionDigits: 0 })}`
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

export default function DrawdownCycleTimeline({
  cycles,
  symbol,
  symbolName,
  interval,
}: DrawdownCycleTimelineProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [activeTab, setActiveTab] = useState<'data' | 'news'>('news')
  const [isExpanded, setIsExpanded] = useState(false)
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [modelList, setModelList] = useState<ModelListState>({ status: 'idle' })
  const [selectedModel, setSelectedModel] = useState<string | null>(null)
  const [marketContexts, setMarketContexts] = useState<MarketContextState>({ status: 'loading' })
  // 결과는 종목·모델·구간별로 보관해 같은 구간을 다시 검색하지 않는다 (검색 횟수가 사용자 사용량이 된다).
  const [aiResults, setAiResults] = useState<Record<string, AiCycleAnalysisResult>>({})
  const [pendingAiKeys, setPendingAiKeys] = useState<string[]>([])
  const requestedAiKeysRef = useRef(new Set<string>())
  const [showPromptMap, setShowPromptMap] = useState<Record<string, boolean>>({})

  function togglePrompt(key: string) {
    setShowPromptMap((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function handleConnected(nextKey: string, nextModelList: GeminiModelList) {
    storeGeminiApiKey(nextKey)
    setApiKey(nextKey)
    setSelectedModel(resolveSelectedModel(nextModelList))
    setModelList({ status: 'ready', models: nextModelList.models })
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

  const geminiModel = apiKey !== null && modelList.status === 'ready' ? selectedModel : null
  const safeCycles = cycles ?? []
  const visibleCycles = isExpanded ? safeCycles : safeCycles.slice(-Math.min(3, safeCycles.length))
  const allCycleKeys = safeCycles.map(cycleKey).join(',')
  const visibleCycleKeys = visibleCycles.map(cycleKey).join(',')

  function aiResultKey(model: string, cycle: DrawdownCycle): string {
    return `${symbol}|${model}|${cycleKey(cycle)}`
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

  // 화면에 보이는 구간만 Gemini로 요약한다.
  useEffect(() => {
    if (apiKey === null || geminiModel === null || marketContexts.status === 'loading') return
    const contexts = marketContexts.status === 'ready' ? marketContexts.contexts : {}
    const requestedKeys = requestedAiKeysRef.current
    const targets = visibleCycles.filter((c) => !requestedKeys.has(aiResultKey(geminiModel, c)))
    if (targets.length === 0) return

    const targetKeys = targets.map((c) => aiResultKey(geminiModel, c))
    targetKeys.forEach((key) => requestedKeys.add(key))
    setPendingAiKeys((prev) => [...prev, ...targetKeys])
    const finishedKeys = new Set<string>()
    let isActive = true

    async function summarize() {
      for (const [index, cycle] of targets.entries()) {
        if (!isActive || apiKey === null || geminiModel === null) return
        const key = targetKeys[index]
        try {
          const result = await getAiCycleAnalysisAction({
            symbol,
            symbolName,
            peakDate: cycle.peakDate,
            troughDate: cycle.troughDate,
            drawdown: cycle.drawdown,
            isCurrent: cycle.isCurrent,
            marketContext: contexts[cycleKey(cycle)] ?? null,
            gemini: { apiKey, model: geminiModel },
          })
          if (!isActive) return
          // 키·모델·한도 문제는 다른 구간에서도 똑같이 실패하므로, 남은 구간은 요청하지 않고 같은 결과를 보여 준다.
          if (result.kind === 'ai-error' && BLOCKING_ERROR_KINDS.has(result.errorKind)) {
            const remainingKeys = targetKeys.slice(index)
            setAiResults((prev) => ({ ...prev, ...Object.fromEntries(remainingKeys.map((k) => [k, result])) }))
            remainingKeys.forEach((k) => finishedKeys.add(k))
            setPendingAiKeys((prev) => prev.filter((k) => !remainingKeys.includes(k)))
            return
          }
          setAiResults((prev) => ({ ...prev, [key]: result }))
        } catch (error) {
          console.error('[DrawdownCycleTimeline] Gemini 요약 요청 실패:', error)
          if (!isActive) return
          requestedKeys.delete(key)
        }
        finishedKeys.add(key)
        setPendingAiKeys((prev) => prev.filter((k) => k !== key))
      }
    }

    summarize()
    return () => {
      isActive = false
      // 끝나지 않은 요청은 다음에 다시 시도할 수 있게 표시를 지운다.
      const unfinished = targetKeys.filter((key) => !finishedKeys.has(key))
      unfinished.forEach((key) => requestedKeys.delete(key))
      setPendingAiKeys((prev) => prev.filter((k) => !unfinished.includes(k)))
    }
    // 보이는 구간·키·모델·비교 수치가 바뀔 때만 다시 확인한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, symbolName, visibleCycleKeys, apiKey, geminiModel, marketContexts])

  // 주요 하락 사이클이 2개 미만이면 안전하게 return null
  if (!cycles || cycles.length < 2) return null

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
    <Card className="border-amber-500/30 bg-amber-500/5 dark:border-amber-500/20 dark:bg-amber-950/20 shadow-md">
      <CardHeader className="pb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="flex items-center gap-2 text-base font-bold">
          <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" />
          <span>
            이 종목은 <span className="text-amber-500">{cycles.length}번</span>의 대규모 하락(-40% 이상)을 경험했습니다
          </span>
        </CardTitle>

        {/* 탭 토글버튼 */}
        <div className="flex items-center rounded-lg bg-background/80 p-1 border shadow-sm self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('news')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
              activeTab === 'news'
                ? 'bg-amber-500 text-white shadow'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            하락 배경 분석
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('data')}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
              activeTab === 'data'
                ? 'bg-amber-500 text-white shadow'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <BarChart2 className="h-3.5 w-3.5" />
            📊 데이터 기준 분석
          </button>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {/* 모드 1: 📊 순수 데이터 기반 모드 */}
        {activeTab === 'data' && (
          <div className="flex flex-col gap-3 animate-in fade-in duration-300">
            <div className="flex items-start gap-2 rounded-lg bg-background/60 p-3 text-xs text-muted-foreground border">
              <Info className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <strong className="text-foreground">데이터 산출 근거:</strong> 전체 역사 중 직전 고점(ATH) 대비 낙폭이 <code className="bg-muted px-1 py-0.5 rounded font-mono text-amber-600">-40%</code> 이하로 폭락했던 대세 하락 구간만 수치적으로 자동 추출한 결과입니다.
              </div>
            </div>

            <div className="flex flex-col gap-2">
              {(isExpanded ? cycles : cycles.slice(-Math.min(3, cycles.length))).map((cycle, idx) => (
                <div
                  key={`${cycle.peakDate}-${idx}`}
                  className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${getDrawdownBg(cycle.drawdown)} ${cycle.isCurrent ? 'ring-2 ring-amber-500/40' : ''}`}
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/10 text-xs font-bold dark:bg-white/10">
                    {isExpanded ? idx + 1 : cycles.length - Math.min(3, cycles.length) + idx + 1}
                  </div>
                  <div className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="font-semibold">{formatDateShort(cycle.peakDate)}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground" />
                    <span className="font-semibold">{cycle.isCurrent ? '현재' : formatDateShort(cycle.troughDate)}</span>
                    <span className="text-muted-foreground">|</span>
                    <span className="text-muted-foreground text-xs">{formatPrice(cycle.peakPrice)} → {formatPrice(cycle.troughPrice)}</span>
                    <span className="text-muted-foreground">|</span>
                    <span className={getDrawdownColor(cycle.drawdown)}>{(cycle.drawdown * 100).toFixed(1)}%</span>
                    {cycle.isCurrent && (
                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-500">← 현재 진행 중</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 모드 2: 같은 기간 시장 비교 + (사용자 키가 있으면) Gemini 검색 요약 */}
        {activeTab === 'news' && (
          <div className="flex flex-col gap-3 animate-in fade-in duration-300">
            <div className="flex flex-col gap-3">
              {visibleCycles.map((cycle, idx) => {
                const key = cycleKey(cycle)
                const resultKey = geminiModel ? aiResultKey(geminiModel, cycle) : null
                const aiResult = resultKey ? aiResults[resultKey] : undefined
                const context = marketContexts.status === 'ready' ? marketContexts.contexts[key] : undefined

                return (
                  <div
                    key={`news-${cycle.peakDate}-${idx}`}
                    className={`relative flex flex-col gap-3 overflow-hidden rounded-xl border p-4 transition-all ${getDrawdownBg(cycle.drawdown)}`}
                  >
                    <div className="flex items-center justify-between border-b pb-2">
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white">
                          {isExpanded ? idx + 1 : cycles.length - Math.min(3, cycles.length) + idx + 1}
                        </span>
                        <span className="text-sm font-bold">
                          {formatDateShort(cycle.peakDate)} ~ {cycle.isCurrent ? '현재 진행 중' : formatDateShort(cycle.troughDate)}
                        </span>
                      </div>
                      <span className={`text-sm ${getDrawdownColor(cycle.drawdown)}`}>
                        {(cycle.drawdown * 100).toFixed(1)}% 하락
                      </span>
                    </div>

                    <CycleMarketContextView context={context} isLoading={marketContexts.status === 'loading'} />

                    {geminiModel && (
                      <CycleAnalysisResultView
                        result={aiResult}
                        isLoading={resultKey !== null && (pendingAiKeys.includes(resultKey) || marketContexts.status === 'loading')}
                        isPromptOpen={!!showPromptMap[key]}
                        onTogglePrompt={() => togglePrompt(key)}
                      />
                    )}
                  </div>
                )
              })}
            </div>

            {/* Gemini 요약 설정: 사용자 본인 API 키 + 모델 선택 */}
            <div className="mt-2 flex flex-col gap-3 rounded-xl border border-purple-500/30 bg-purple-500/5 p-4 text-xs dark:bg-purple-950/20">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-1.5 text-sm font-bold text-purple-700 dark:text-purple-300 sm:text-base">
                  <Sparkles className="h-5 w-5 shrink-0 text-purple-500" />
                  <span>Gemini 요약 설정</span>
                </div>
                {modelList.status === 'ready' && (
                  <GeminiModelSelector
                    models={modelList.models}
                    selectedModel={selectedModel}
                    onModelChange={handleModelChange}
                  />
                )}
                {modelList.status === 'loading' && (
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> 모델 목록을 불러오는 중…
                  </span>
                )}
              </div>

              <p className="leading-relaxed text-muted-foreground">
                위 수치는 같은 기간의 지수·환율 종가로 계산한 값입니다. 본인의 Gemini API 키를 연결하면 Gemini가 Google
                검색으로 구간마다 당시 사건을 찾아 종목 요인과 시장 상황으로 나눠 요약합니다. 화면에 보이는 구간만
                요약하며, 검색 횟수만큼 키 계정의 사용량이 늘어납니다.
              </p>

              {modelList.status === 'error' && (
                <p className="rounded-lg border border-red-500/30 bg-red-500/5 p-2 font-semibold break-all text-red-700 dark:text-red-400">
                  {modelList.message}
                </p>
              )}

              <div className="flex flex-col gap-2 border-t border-purple-500/10 pt-3">
                <GeminiApiKeyInput
                  apiKey={apiKey}
                  modelCount={modelList.status === 'ready' ? modelList.models.length : null}
                  onConnected={handleConnected}
                  onDisconnect={handleDisconnect}
                />
                <span className="text-[11px] leading-relaxed text-muted-foreground">
                  키는 이 브라우저에만 저장되고, 요약을 요청할 때만 서버를 거쳐 Gemini로 전달됩니다. 사용량과 요금은
                  키를 만든 본인의 Google 계정에 집계됩니다.
                </span>
              </div>
            </div>
          </div>
        )}

        {/* 더보기 / 접기 버튼 */}
        {cycles.length > 3 && (
          <button
            type="button"
            className="flex items-center justify-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors py-1"
            onClick={() => setIsExpanded((prev) => !prev)}
          >
            {isExpanded ? (
              <>
                접기 <ChevronUp className="h-3 w-3" />
              </>
            ) : (
              <>
                {cycles.length - 3}개 더 보기 <ChevronDown className="h-3 w-3" />
              </>
            )}
          </button>
        )}

        {/* 최근 사이클 기준 재분석 추천 */}
        {recommendedStartDate && currentCycle && (
          <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 dark:bg-emerald-950/20">
            <div className="flex items-center gap-2 text-sm">
              <TrendingDown className="h-4 w-4 text-emerald-500" />
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                💡 최근 사이클 기준 재분석 추천
              </span>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              과거 20년 전의 극단적 하락 이벤트(워크아웃 등)가 현재 분석을 왜곡할 수 있습니다.
              최근 사이클({formatDateShort(recommendedStartDate)}~) 기준으로 재분석하면 현재 상황에 훨씬 더 적합한 실질 리스크 판단이 가능합니다.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="w-fit border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-400 font-bold"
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


