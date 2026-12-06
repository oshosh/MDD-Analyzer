'use client'

import { AlertCircle, ExternalLink, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@shared/ui/button'
import type { AiCycleAnalysisResult, SourcedText } from '../lib/aiCycleService'
import type { GroundingSource } from '../lib/geminiClient'
import { AiPromptResponseViewer } from './AiPromptResponseViewer'
import { SearchSuggestions } from './SearchSuggestions'

function SourceMarks({ numbers, sources }: { numbers: number[]; sources: GroundingSource[] }) {
  if (numbers.length === 0) return null
  return (
    <span className="ml-1 inline-flex gap-0.5 align-super text-[10px]">
      {numbers.map((n) => (
        <a
          key={n}
          href={sources[n - 1]?.uri}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
        >
          [{n}]
        </a>
      ))}
    </span>
  )
}

function FactorList({ title, items, sources }: { title: string; items: SourcedText[]; sources: GroundingSource[] }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-bold text-muted-foreground">{title}</span>
      <ul className="flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed text-foreground/90 sm:text-sm">
        {items.map((item, index) => (
          <li key={index}>
            {item.text}
            <SourceMarks numbers={item.sourceNumbers} sources={sources} />
          </li>
        ))}
      </ul>
    </div>
  )
}

interface CycleAnalysisResultViewProps {
  result: AiCycleAnalysisResult | undefined
  isLoading: boolean
  hasGeminiKey: boolean
  onFindCause: () => void
  isPromptOpen: boolean
  onTogglePrompt: () => void
}

function FindCausePrompt({ hasGeminiKey, onFindCause }: { hasGeminiKey: boolean; onFindCause: () => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-purple-500/40 bg-background/60 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-bold text-foreground">이 구간은 왜 떨어졌을까요?</span>
        <span className="text-xs leading-relaxed text-muted-foreground">
          Gemini가 당시 사건을 종목 요인 · 시장 상황 · 날짜별 사건으로 정리합니다. 결제를 설정한 키는 Google 검색 출처까지 붙습니다.
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-start gap-0.5 sm:items-end">
        <Button
          size="sm"
          onClick={onFindCause}
          className="h-8 bg-purple-600 px-3 text-xs font-bold text-white hover:bg-purple-700"
        >
          <Sparkles className="mr-1 h-3.5 w-3.5" />
          Gemini로 원인 찾기
        </Button>
        {!hasGeminiKey && <span className="text-[11px] text-muted-foreground">무료로 발급받는 Gemini 키가 필요합니다</span>}
      </div>
    </div>
  )
}

/** 구간별 Gemini 원인 분석: 요청 전 안내, 진행 중, 결과, 오류 */
export function CycleAnalysisResultView({
  result,
  isLoading,
  hasGeminiKey,
  onFindCause,
  isPromptOpen,
  onTogglePrompt,
}: CycleAnalysisResultViewProps) {
  if (!result) {
    if (!isLoading) return <FindCausePrompt hasGeminiKey={hasGeminiKey} onFindCause={onFindCause} />
    return (
      <div className="flex items-center gap-2 py-2 text-xs font-semibold text-purple-600 dark:text-purple-400">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-purple-500" />
        <span>Gemini가 당시 상황을 정리하고 있습니다… 길게는 1분쯤 걸립니다.</span>
      </div>
    )
  }

  if (result.kind === 'ai-error') {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-red-500/25 bg-background/60 p-3">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <p className="text-xs leading-relaxed font-semibold text-foreground sm:text-sm">{result.message}</p>
            {result.detail && (
              <details className="text-[11px] text-muted-foreground">
                <summary className="w-fit cursor-pointer select-none hover:text-foreground">Google 응답 원문</summary>
                <p className="mt-1 max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">{result.detail}</p>
              </details>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={onFindCause} className="h-7 shrink-0 px-2.5 text-xs">
            다시 시도
          </Button>
        </div>
        {result.rawResponse !== null && (
          <AiPromptResponseViewer
            isOpen={isPromptOpen}
            onToggle={onTogglePrompt}
            model={result.model}
            prompt={result.prompt}
            rawResponse={result.rawResponse}
          />
        )}
      </div>
    )
  }

  const isSearchBased = result.basis === 'search'
  const isGrounded = result.sources.length > 0
  const hasFactors = result.companyFactors.length + result.marketFactors.length + result.keyDates.length > 0

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-purple-500/20 bg-purple-500/5 p-3">
      {!isSearchBased && (
        <div className="flex flex-col gap-0.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2">
          <span className="text-xs font-bold text-amber-800 dark:text-amber-300">검색 없이 작성 · 출처 없음</span>
          <span className="text-[11px] leading-relaxed text-amber-900/80 dark:text-amber-200/80">
            무료 키는 Google 검색을 쓸 수 없어 Gemini가 이미 알고 있는 내용으로 썼습니다. 틀린 내용이 있을 수 있고, 최근
            사건은 모를 수 있으니 따로 확인하세요.
          </span>
        </div>
      )}

      <div className="flex items-start gap-1.5">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-purple-500" />
        <p className="text-sm font-bold text-purple-800 dark:text-purple-200">
          {result.headline.text}
          <SourceMarks numbers={result.headline.sourceNumbers} sources={result.sources} />
        </p>
      </div>

      <FactorList title="종목 고유 요인" items={result.companyFactors} sources={result.sources} />
      <FactorList title="시장·경제 상황" items={result.marketFactors} sources={result.sources} />

      {result.keyDates.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-bold text-muted-foreground">주요 날짜</span>
          <ul className="flex flex-col gap-1 text-xs leading-relaxed text-foreground/90 sm:text-sm">
            {result.keyDates.map((item, index) => (
              <li key={`${item.date}-${index}`} className="flex gap-2">
                <span className="shrink-0 font-mono text-muted-foreground">{item.date}</span>
                <span>
                  {item.text}
                  <SourceMarks numbers={item.sourceNumbers} sources={result.sources} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!hasFactors && (
        <p className="text-xs text-muted-foreground">
          {isSearchBased ? '검색으로 확인된 구체적인 사건이 없습니다.' : 'Gemini가 확실히 아는 구체적인 사건이 없습니다.'}
        </p>
      )}

      {!isSearchBased ? null : isGrounded ? (
        <div className="flex flex-col gap-1 border-t border-purple-500/15 pt-2">
          <span className="text-xs font-bold text-muted-foreground">출처</span>
          <ol className="flex flex-col gap-0.5">
            {result.sources.map((source, index) => (
              <li key={`${source.uri}-${index}`}>
                <a
                  href={source.uri}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-center gap-1 text-xs text-blue-600 hover:underline dark:text-blue-400"
                >
                  <span className="shrink-0 font-mono text-muted-foreground">[{index + 1}]</span>
                  <span className="truncate">{source.title}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
          이 답변에는 Google 검색 근거가 붙지 않았습니다. 모델 자체 지식일 수 있으니 따로 확인하세요.
        </p>
      )}

      {result.searchSuggestionsHtml && <SearchSuggestions html={result.searchSuggestionsHtml} />}

      <p className="text-[11px] text-muted-foreground">
        {result.model} · {isSearchBased ? 'Google 검색 기반 AI 요약 · 출처에서 사실을 확인하세요.' : '모델 지식 기반 AI 요약'}
      </p>

      <AiPromptResponseViewer
        isOpen={isPromptOpen}
        onToggle={onTogglePrompt}
        model={result.model}
        prompt={result.prompt}
        rawResponse={result.rawResponse}
      />
    </div>
  )
}
