'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, ExternalLink, KeyRound, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@shared/ui/button'
import { Input } from '@shared/ui/input'
import { listGeminiModelsAction, type GeminiModelList } from '../actions/actions'

// 2026-12 기준 Google AI Studio의 키 목록 페이지. 오른쪽 위 "API 키 만들기" → 창의 "키 만들기" 순서다.
const AI_STUDIO_API_KEYS_URL = 'https://aistudio.google.com/app/api-keys'

type ConnectState = { status: 'idle' } | { status: 'checking' } | { status: 'error'; message: string }

interface GeminiApiKeyInputProps {
  apiKey: string | null
  modelCount: number | null
  onConnected: (apiKey: string, modelList: GeminiModelList) => void
  onDisconnect: () => void
  /** 처음 그려질 때 입력란에 커서를 둔다 */
  autoFocus?: boolean
}

/** AI Studio 화면의 버튼 이름을 실제 버튼처럼 보여 준다. */
function ButtonLabel({ children }: { children: ReactNode }) {
  return (
    <span className="mx-0.5 inline-flex items-center gap-1 rounded-full border bg-background px-2 py-px text-[11px] font-semibold whitespace-nowrap text-foreground">
      {children}
    </span>
  )
}

function StepNumber({ value }: { value: number }) {
  return (
    <span className="mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-purple-600 text-[10px] font-bold text-white">
      {value}
    </span>
  )
}

export function GeminiApiKeyInput({ apiKey, modelCount, onConnected, onDisconnect, autoFocus = false }: GeminiApiKeyInputProps) {
  const [draftKey, setDraftKey] = useState('')
  const [connectState, setConnectState] = useState<ConnectState>({ status: 'idle' })
  const [isAwaitingReturn, setIsAwaitingReturn] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  // AI Studio 탭에서 돌아오면 바로 붙여 넣을 수 있게 입력란에 커서를 둔다.
  useEffect(() => {
    if (!isAwaitingReturn) return
    function handleReturn() {
      inputRef.current?.focus()
      setIsAwaitingReturn(false)
    }
    window.addEventListener('focus', handleReturn)
    return () => window.removeEventListener('focus', handleReturn)
  }, [isAwaitingReturn])

  async function connect(rawKey: string) {
    const key = rawKey.trim()
    if (!key || connectState.status === 'checking') return
    setConnectState({ status: 'checking' })
    try {
      const result = await listGeminiModelsAction(key)
      if (!result.ok) {
        setConnectState({ status: 'error', message: result.error.message })
        return
      }
      setDraftKey('')
      setConnectState({ status: 'idle' })
      onConnected(key, result.value)
    } catch {
      setConnectState({ status: 'error', message: '키를 확인하지 못했습니다. 잠시 후 다시 시도하세요.' })
    }
  }

  if (apiKey) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Gemini 연결됨{modelCount !== null ? ` · 모델 ${modelCount}개` : ''} · …{apiKey.slice(-4)}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={onDisconnect}
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <Trash2 className="mr-1 h-3 w-3" /> 키 삭제
        </Button>
      </div>
    )
  }

  const isChecking = connectState.status === 'checking'

  return (
    <div className="flex w-full flex-col gap-3">
      <ol className="flex flex-col gap-2 text-xs leading-relaxed text-foreground/90">
        <li className="flex gap-2">
          <StepNumber value={1} />
          <span>
            <a
              href={AI_STUDIO_API_KEYS_URL}
              target="_blank"
              rel="noreferrer"
              onClick={() => setIsAwaitingReturn(true)}
              className="inline-flex items-center gap-0.5 font-semibold text-purple-700 underline-offset-2 hover:underline dark:text-purple-300"
            >
              Google AI Studio 키 페이지
              <ExternalLink className="h-3 w-3" />
            </a>
            를 열고 Google 계정으로 로그인합니다.
          </span>
        </li>
        <li className="flex gap-2">
          <StepNumber value={2} />
          <span>
            오른쪽 위
            <ButtonLabel>
              <KeyRound className="h-3 w-3" /> API 키 만들기
            </ButtonLabel>
            를 누르고, 뜨는 창에서 그대로
            <ButtonLabel>키 만들기</ButtonLabel>
            를 누릅니다.
          </span>
        </li>
        <li className="flex gap-2">
          <StepNumber value={3} />
          <span>만들어진 키를 복사해 아래에 붙여 넣으면 바로 확인합니다.</span>
        </li>
      </ol>

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          void connect(draftKey)
        }}
      >
        <div className="flex items-center gap-1.5">
          <Input
            ref={inputRef}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="여기에 키 붙여넣기"
            aria-label="Gemini API 키"
            aria-invalid={connectState.status === 'error'}
            value={draftKey}
            disabled={isChecking}
            onChange={(event) => {
              setDraftKey(event.target.value)
              if (connectState.status === 'error') setConnectState({ status: 'idle' })
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData('text').trim()
              if (!pasted) return
              event.preventDefault()
              setDraftKey(pasted)
              void connect(pasted)
            }}
            className="h-8 min-w-0 flex-1 font-mono text-xs sm:max-w-72"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!draftKey.trim() || isChecking}
            className="h-8 shrink-0 px-3 text-xs"
          >
            {isChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '연결'}
          </Button>
        </div>
        <p role="status" className="min-h-4 text-[11px]">
          {isChecking && <span className="text-muted-foreground">키를 확인하는 중…</span>}
          {connectState.status === 'error' && (
            <span className="break-all text-red-600 dark:text-red-400">{connectState.message}</span>
          )}
        </p>
      </form>
    </div>
  )
}
