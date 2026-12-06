/**
 * 사용자의 Gemini API 키와 선택한 모델을 이 브라우저의 localStorage에만 보관한다.
 */

const API_KEY_STORAGE_KEY = 'mdd_gemini_api_key'
const MODEL_STORAGE_KEY = 'mdd_gemini_model'
// 이전 버전이 Google 로그인 토큰(또는 API 키)을 넣던 자리
const LEGACY_TOKEN_STORAGE_KEY = 'mdd_google_user_token'
const GOOGLE_API_KEY_PREFIX = 'AIza'

function hasStorage(): boolean {
  return typeof window !== 'undefined'
}

/** 저장된 키를 읽는다. 이전 버전의 저장값은 API 키면 옮기고, 로그인 토큰이면 지운다. */
export function readStoredGeminiApiKey(): string | null {
  if (!hasStorage()) return null
  const legacy = localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY)
  if (legacy !== null) {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
    if (legacy.startsWith(GOOGLE_API_KEY_PREFIX) && localStorage.getItem(API_KEY_STORAGE_KEY) === null) {
      localStorage.setItem(API_KEY_STORAGE_KEY, legacy)
    }
  }
  return localStorage.getItem(API_KEY_STORAGE_KEY)
}

export function storeGeminiApiKey(apiKey: string | null): void {
  if (!hasStorage()) return
  if (apiKey === null) localStorage.removeItem(API_KEY_STORAGE_KEY)
  else localStorage.setItem(API_KEY_STORAGE_KEY, apiKey)
}

/** 마지막으로 원인 분석에 성공한 모델. 다음 분석에서 이 모델부터 시도한다. */
export function readStoredGeminiModel(): string | null {
  return hasStorage() ? localStorage.getItem(MODEL_STORAGE_KEY) : null
}

export function storeGeminiModel(model: string): void {
  if (hasStorage()) localStorage.setItem(MODEL_STORAGE_KEY, model)
}
