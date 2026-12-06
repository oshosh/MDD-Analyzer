# AI 티 제거 점검표

2026-12-07 기준 `src/` 전체(.tsx 67개)를 훑고 로컬 화면(QLD, 삼성전자)을 확인해 정리했다.
기준은 impeccable.style의 슬롭 패턴, Wikipedia "Signs of AI writing", Vercel Web Interface Guidelines.

한 번에 다 고치지 않는다. 아래 순서대로 한 단계씩 PR을 나누고, 단계마다 390px·414px·데스크톱·다크 모드 화면을 확인한다.

## 1. 문구 (가장 눈에 띄고 규칙 위반도 섞여 있음)

| 패턴 | 개수 | 대표 위치 |
| --- | --- | --- |
| 화면 문구 속 이모지 | 63개, 10개 파일 | `QldCalculatorPanel`(17), `QldStrategyComparisonChart`(12), `NormalDistributionChart`(10), `MethodologyGuide`(7), `BuySignalPanel`(5), 상단 탭 버튼 3개 |
| 과장 표현 | 28곳 | "🔥 무조건 사야 할 기회!", "A+ (역사적 대기회)", "스마트 계좌", "무지성 DCA", "최고의 타이밍" |
| 매수·매도 지시 | `BuySignalPanel`, `QldCalculatorPanel`, `NormalDistributionChart` | "적극 매수 적기", "지금 사면 위험", "손실 구간 매도 금지!" |
| 영어 마케팅 문구 | `MddContents.tsx:85-88` | "MDD INSIGHT", "Advanced Risk & EVH Portfolio Suite" |
| 메타 설명 | `layout.tsx:12,50,65` | "데이터 기반의 객관적인 투자 인사이트를 제공하는 모던 웹 대시보드" |

매수·매도 지시와 "무조건 사야 할" 같은 문구는 `.agents/rules/01-project-scope.md`의
"투자 의견/추천/해석/코멘트 출력 금지"에 이미 걸린다. 수치(백분위, 승률, 평균 수익)만 남기고 판정 문장을 뺀다.

## 2. 장식

| 패턴 | 개수 | 비고 |
| --- | --- | --- |
| `backdrop-blur` (glassmorphism) | 23곳, 20개 파일 | 규칙 문서가 glassmorphism을 요구하고 있어 규칙부터 고쳐야 함 |
| `shadow-xl` / `shadow-2xl` | 20곳 | 얇은 테두리 + 넓은 그림자 조합 |
| `font-black` | 28곳 | 굵기 단계가 너무 많음 |
| `uppercase` + `tracking-widest` | 30곳 | 한글 UI에 영어 대문자 라벨 (예: "ADVANCED RISK …") |
| 그라데이션 | 9곳 | `InvestorBarRow`, `RecoveryTable`, `BuySignalPanel` |
| `animate-pulse` 등 | 8곳 | 로딩 외 장식용 깜빡임 |
| 한쪽 굵은 색 띠 (`border-l-4`) | 1곳 | `BuySignalPanel` |
| `rounded-2xl` / `rounded-3xl` | 13곳 | 카드 모서리 과다 |

## 3. 레이아웃

- 대시보드 요약 KPI 카드 9개가 모두 "둥근 아이콘 타일 + 작은 라벨 + 큰 숫자" 같은 모양이고, 일부만 연한 색 배경이다
  (icon-tile-stack, identical-card-grids). 숫자 표에 가깝게 바꾸면 읽기 쉽다.
- 카드 안에 카드가 들어간 곳이 많다 (하락 사이클 카드, 매수 판정, QLD 계산기).
- 한 화면에 설명 박스("💡 쉽게 보는 법", "💡 초간단 운용 원리 가이드")가 반복된다.

## 4. 색과 글자

- 기본색이 Material 3 기본 보라 `#6750a4` / `#d0bcff` 그대로다. "AI가 고른 색"의 대표 사례.
- 글꼴 지정이 없어 시스템 기본 글꼴이다. 숫자 열에 `tabular-nums`가 일정하지 않다.
- `text-[10px]`·`text-[11px]`가 114곳, 25개 파일이다. 본문·라벨은 최소 12px로 올린다.

## 5. 복잡도

- `QldCalculatorPanel.tsx` 619줄, `BuySignalPanel.tsx` 579줄, `MethodologyGuide.tsx` 430줄. 화면 문구·계산·표시가 한 파일에 섞여 있다.
- 문구를 고치는 단계에서 함께 나눈다 (계산은 `lib`, 문구 상수는 파일 상단, 표시만 `ui`).

## 수정 순서

1. 문구: 이모지·과장 표현·매수/매도 지시 제거, 헤더·메타 문구를 평범한 제품 이름과 설명으로
2. 장식: blur·큰 그림자·그라데이션·장식 깜빡임·대문자 라벨·과한 굵기 정리
3. 레이아웃: KPI 카드를 표 형태로, 카드 중첩과 반복 설명 박스 정리
4. 색·글꼴: 고른 팔레트와 글꼴로 토큰 교체, 12px 하한, 숫자 `tabular-nums`
5. 큰 파일 나누기
6. 각 단계 뒤 Playwright로 390px·414px·데스크톱·다크 모드 스크린샷 확인

## 먼저 정해야 할 것

- 색: 팔레트 hex 값 또는 참고할 브랜드 디자인 시스템
- 규칙 문서: `.agents/rules/02-frontend-ui.md`의 "Material 3 컬러 토큰 필수", "Glassmorphism" 문구를 바꿀지
