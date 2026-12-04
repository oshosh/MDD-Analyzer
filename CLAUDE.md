# MDD Analyzer — Claude Code 지침

이 저장소의 에이전트 지침 원본은 Antigravity 형식의 [`.agents/`](.agents/)입니다.
Claude Code는 이 파일을 통해 같은 원본을 읽습니다. 지침을 고칠 때는 `.agents/`의
원본만 수정하고, 이 파일이나 `.claude/`에 내용을 복제하지 마십시오.

- 스킬: `.claude/skills/<name>` → `.agents/skills/<name>` 심볼릭 링크
- 조건부 규칙: `.claude/rules/09-…` → `.agents/rules/09-…` (frontmatter `paths`로 로드 범위 지정)
- MCP: `.mcp.json` (Antigravity의 `.agents/settings.json` `mcpServers`와 동일하게 유지)
- 새 스킬·규칙을 추가했다면 `pnpm run verify:claude-guidance`로 링크와 참조를 확인하십시오.

## 프로젝트 개요

@.agents/AGENTS.md

## 항상 적용되는 규칙

`.agents/AGENTS.md` 안의 `@.agents/...` 참조는 저장소 루트 기준이라 Claude Code에서는
상대 경로로 해석되지 않습니다. 같은 규칙을 아래에서 루트 기준으로 직접 가져옵니다.

@.agents/rules/01-project-scope.md
@.agents/rules/07-typescript-strictness.md
@.agents/rules/00-tech-stack.md
@.agents/rules/06-quality-standards.md
@.agents/rules/02-frontend-ui.md
@.agents/rules/03-data-api.md
@.agents/rules/04-math-validation.md
@.agents/rules/05-folder-architecture.md
@.agents/rules/08-code-quality-standards.md
@.agents/rules/10-agent-harness-and-qa.md

## 작업별 지침

- 한국 주식 검색·투자자 수급 기능: `.agents/rules/09-kr-stock-and-search-pipeline.md`와
  `kr-stock-investor-trend`, `global-symbol-ko-search` 스킬을 따르십시오.
- 기획·기능 구현·리팩터링·검증 설계: `harness-engineering` 스킬을 사용하십시오.
- 금융 계산 로직을 바꾼 뒤에는 반드시 `pnpm test`를 실행하십시오.
