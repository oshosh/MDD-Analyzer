'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shared/ui/select'
import { Text } from '@shared/ui/text'
import type { GeminiModelOption } from '../lib/geminiClient'

interface GeminiModelSelectorProps {
  models: GeminiModelOption[]
  selectedModel: string | null
  onModelChange: (model: string) => void
}

/** 사용자 키로 받아 온 모델 목록에서 요약에 쓸 모델을 고른다. */
export function GeminiModelSelector({ models, selectedModel, onModelChange }: GeminiModelSelectorProps) {
  return (
    <div className="flex items-center gap-2">
      <Text variant="small" textColor="muted" className="shrink-0 font-bold">
        모델:
      </Text>
      <Select value={selectedModel ?? undefined} onValueChange={onModelChange}>
        <SelectTrigger
          size="sm"
          className="w-[240px] max-w-full border-purple-500/40 text-xs font-bold text-purple-700 dark:text-purple-300"
        >
          <SelectValue placeholder="모델을 선택하세요" />
        </SelectTrigger>
        <SelectContent>
          {models.map((model) => (
            <SelectItem key={model.id} value={model.id} className="text-xs">
              {model.displayName}
              <span className="ml-1 font-mono text-[10px] text-muted-foreground">{model.id}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
