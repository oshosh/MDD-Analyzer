'use client'

import { useState } from 'react'

const DEFAULT_HEIGHT = 56

/**
 * Google이 그라운딩 결과와 함께 표시하도록 요구하는 검색 추천.
 * 받은 HTML 내용은 고치지 않고, 스크립트가 실행되지 않는 sandbox iframe에 띄운다.
 * 추천 링크가 iframe 안이 아니라 새 탭에서 열리도록 <base target>만 앞에 붙인다.
 */
export function SearchSuggestions({ html }: { html: string }) {
  const [height, setHeight] = useState(DEFAULT_HEIGHT)

  return (
    <iframe
      title="Google 검색 추천"
      srcDoc={`<base target="_blank">${html}`}
      sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
      onLoad={(event) => {
        const contentHeight = event.currentTarget.contentDocument?.documentElement.scrollHeight
        if (contentHeight) setHeight(contentHeight)
      }}
      style={{ height }}
      className="w-full rounded-md border-0 bg-transparent"
    />
  )
}
