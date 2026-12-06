'use client'

import { ChevronDown, ChevronUp, FileText } from 'lucide-react'
import { Button } from '@shared/ui/button'
import { Text } from '@shared/ui/text'

interface AiPromptResponseViewerProps {
  isOpen: boolean
  onToggle: () => void
  model: string
  prompt: string
  /** Gemini가 보낸 텍스트 원문. 호출이 실패해 응답이 없으면 null */
  rawResponse: string | null
}

export function AiPromptResponseViewer({ isOpen, onToggle, model, prompt, rawResponse }: AiPromptResponseViewerProps) {
  return (
    <div className="mt-2 border-t border-purple-500/20 pt-2 pl-6">
      <Button
        variant="ghost"
        size="sm"
        onClick={onToggle}
        className="h-7 px-2 text-xs font-bold text-purple-600 hover:bg-purple-500/10 hover:text-purple-700 dark:text-purple-400 dark:hover:text-purple-300"
      >
        <FileText className="mr-1 h-3.5 w-3.5 text-purple-500" />
        {isOpen ? 'Gemini 요청·응답 원문 닫기' : 'Gemini 요청·응답 원문 보기'}
        {isOpen ? <ChevronUp className="ml-1 h-3.5 w-3.5" /> : <ChevronDown className="ml-1 h-3.5 w-3.5" />}
      </Button>

      {isOpen && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg border border-purple-500/30 bg-black/90 p-3.5 font-mono text-xs text-purple-200 animate-in fade-in duration-200">
          <div>
            <Text variant="small" className="font-bold text-purple-400">
              1. 보낸 프롬프트 ({model})
            </Text>
            <pre className="mt-1 max-h-80 overflow-auto rounded border border-white/10 bg-black/50 p-2.5 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
              {prompt}
            </pre>
          </div>
          <div>
            <Text variant="small" className="font-bold text-emerald-400">
              2. Gemini 응답 원문
            </Text>
            <pre className="mt-1 max-h-80 overflow-auto rounded border border-white/10 bg-black/50 p-2.5 font-mono text-xs whitespace-pre-wrap text-emerald-300">
              {rawResponse ?? '응답 없음 (호출 실패)'}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}
