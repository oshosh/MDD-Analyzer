'use client'

import { AlertCircle, ExternalLink, Loader2, Newspaper, Sparkles } from 'lucide-react'
import { Text } from '@shared/ui/text'
import type { AiCycleAnalysisResult, CycleSummaryBasis } from '../lib/aiCycleService'
import type { PeriodNewsArticle } from '../lib/periodNewsFetcher'
import { AiPromptResponseViewer } from './AiPromptResponseViewer'

const BASIS_LABEL: Record<CycleSummaryBasis, string> = {
  articles: '수집 기사 기반',
  'general-knowledge': '모델 일반 지식 기반 (기사로 확인 안 됨)',
  insufficient: '근거 부족',
}

interface SourceListProps {
  sources: PeriodNewsArticle[]
  usedArticleNumbers?: number[]
}

function SourceList({ sources, usedArticleNumbers = [] }: SourceListProps) {
  if (sources.length === 0) {
    return <p className="pl-6 text-xs text-muted-foreground">이 기간의 관련 기사를 찾지 못했습니다.</p>
  }
  return (
    <div className="flex flex-col gap-1 border-t border-purple-500/20 pt-2 pl-6">
      <span className="text-xs font-bold text-muted-foreground">Google 뉴스 검색 결과</span>
      {sources.map((source, index) => {
        const articleNumber = index + 1
        const isUsed = usedArticleNumbers.includes(articleNumber)
        return (
          <a
            key={`${source.link}-${index}`}
            href={source.link}
            target="_blank"
            rel="noreferrer"
            className="flex min-w-0 items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span className="shrink-0 font-mono text-muted-foreground">[{articleNumber}]</span>
            <span className="truncate">{source.title}</span>
            {source.pubYear !== null && <span className="shrink-0 text-muted-foreground">({source.pubYear})</span>}
            {isUsed && (
              <span className="shrink-0 rounded bg-purple-500/15 px-1.5 text-[10px] font-bold text-purple-700 dark:text-purple-300">
                요약 근거
              </span>
            )}
          </a>
        )
      })}
    </div>
  )
}

interface CycleAnalysisResultViewProps {
  result: AiCycleAnalysisResult | undefined
  isLoading: boolean
  isPromptOpen: boolean
  onTogglePrompt: () => void
}

export function CycleAnalysisResultView({ result, isLoading, isPromptOpen, onTogglePrompt }: CycleAnalysisResultViewProps) {
  if (!result) {
    if (!isLoading) return null
    return (
      <div className="flex items-center gap-2 py-3 text-xs font-semibold text-purple-600 dark:text-purple-400">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-purple-500" />
        <span>관련 기사를 찾고 있습니다…</span>
      </div>
    )
  }

  if (result.kind === 'news-only') {
    return (
      <div className="flex flex-col gap-1.5 pt-1">
        <div className="flex items-center gap-1.5 text-sm font-bold text-amber-700 dark:text-amber-400">
          <Newspaper className="h-4 w-4 shrink-0" />
          <span>당시 관련 기사</span>
        </div>
        <SourceList sources={result.sources} />
      </div>
    )
  }

  if (result.kind === 'ai-error') {
    return (
      <div className="flex flex-col gap-2 pt-1">
        <div className="flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/5 p-2.5 text-xs font-semibold text-red-700 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="break-all">Gemini 요약을 만들지 못했습니다: {result.message}</span>
        </div>
        <SourceList sources={result.sources} />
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

  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex items-start gap-1.5">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-purple-500" />
        <Text variant="large" className="font-extrabold text-purple-700 dark:text-purple-300">
          {result.headline}
        </Text>
      </div>
      <Text
        variant="p"
        className="rounded-lg border border-purple-500/10 bg-purple-500/5 p-2.5 pl-6 text-xs leading-relaxed font-semibold text-foreground/90 sm:text-sm"
      >
        {result.summary}
      </Text>
      <p className="pl-6 text-[11px] text-muted-foreground">
        {BASIS_LABEL[result.basis]} · {result.model} 생성 · AI 요약이므로 원문 기사로 사실을 확인하세요.
      </p>
      <SourceList sources={result.sources} usedArticleNumbers={result.usedArticleNumbers} />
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
