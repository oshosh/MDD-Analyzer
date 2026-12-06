'use client'

import { useState } from 'react'
import { CheckCircle2, Key, Trash2 } from 'lucide-react'
import { Button } from '@shared/ui/button'
import { Input } from '@shared/ui/input'

const AI_STUDIO_API_KEY_URL = 'https://aistudio.google.com/app/apikey'

interface GeminiApiKeyInputProps {
  apiKey: string | null
  onApiKeyChange: (apiKey: string | null) => void
}

export function GeminiApiKeyInput({ apiKey, onApiKeyChange }: GeminiApiKeyInputProps) {
  const [draftKey, setDraftKey] = useState('')

  function handleSave() {
    const trimmed = draftKey.trim()
    if (!trimmed) return
    onApiKeyChange(trimmed)
    setDraftKey('')
  }

  if (apiKey) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-600">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Gemini API 키 저장됨 (…{apiKey.slice(-4)})
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onApiKeyChange(null)}
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <Trash2 className="mr-1 h-3 w-3" /> 키 삭제
        </Button>
      </div>
    )
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        handleSave()
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          type="password"
          autoComplete="off"
          placeholder="Gemini API 키"
          aria-label="Gemini API 키"
          value={draftKey}
          onChange={(event) => setDraftKey(event.target.value)}
          className="h-8 w-56 font-mono text-xs"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!draftKey.trim()}
          className="h-8 bg-purple-600 px-3 text-xs font-bold text-white hover:bg-purple-700"
        >
          <Key className="mr-1 h-3.5 w-3.5" /> 저장
        </Button>
      </div>
      <a
        href={AI_STUDIO_API_KEY_URL}
        target="_blank"
        rel="noreferrer"
        className="text-[11px] text-purple-600 hover:underline dark:text-purple-400"
      >
        Google AI Studio에서 키 발급받기
      </a>
    </form>
  )
}
