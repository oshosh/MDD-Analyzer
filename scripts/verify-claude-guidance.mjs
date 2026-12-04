// Claude Code가 .agents 원본 지침을 그대로 읽는지 확인합니다.
// - CLAUDE.md의 @import가 모두 실제 파일을 가리키는지
// - .agents/AGENTS.md가 참조하는 규칙을 CLAUDE.md도 모두 가져오는지
// - .agents/skills의 모든 스킬이 .claude/skills 링크로 노출되는지
// - .claude/rules 링크가 원본을 가리키고 paths frontmatter를 갖는지
// - .mcp.json과 .agents/settings.json의 MCP 서버 정의가 같은지
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, relative, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => resolve(root, ...p)

function fail(message) {
  console.error(`✗ ${message}`)
  process.exitCode = 1
}

function read(path) {
  if (!existsSync(path)) {
    fail(`파일을 찾을 수 없습니다: ${path}`)
    return ''
  }
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

function importsOf(markdown) {
  return [...markdown.matchAll(/^@(\S+)\s*$/gm)].map((m) => m[1])
}

function frontmatter(markdown) {
  return /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1] ?? ''
}

function parseJsonc(source) {
  return JSON.parse(source.replace(/^\s*\/\/.*$/gm, ''))
}

function isLinkInto(linkPath, targetDir) {
  if (!existsSync(linkPath)) return false
  if (!lstatSync(linkPath).isSymbolicLink()) return false
  const rel = relative(realpathSync(targetDir), realpathSync(linkPath))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

// 'src/features/x/**/*' → 'src/features/x' (첫 glob 문자 앞까지의 디렉터리)
function staticPrefix(glob) {
  const parts = glob.split('/')
  const index = parts.findIndex((part) => /[*?[\]{}()!]/.test(part))
  return (index === -1 ? parts : parts.slice(0, index)).join('/')
}

function yamlList(fm, key) {
  const block = new RegExp(`^${key}:\\s*\\n((?:\\s+-.*\\n?)+)`, 'm').exec(fm)?.[1] ?? ''
  return [...block.matchAll(/-\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((m) => m[1])
}

function globList(fm) {
  const value = /^globs:\s*['"]?([^'"\n]*)['"]?\s*$/m.exec(fm)?.[1] ?? ''
  return value.split(',').map((g) => g.trim()).filter(Boolean)
}

// 1. CLAUDE.md imports
const claudeMd = read(at('CLAUDE.md'))
const claudeImports = importsOf(claudeMd)
for (const path of claudeImports) {
  if (!existsSync(at(path))) fail(`CLAUDE.md의 import 대상이 없습니다: ${path}`)
}

// 2. 원본이 참조하는 규칙을 CLAUDE.md도 모두 가져오는지
const sourceImports = importsOf(read(at('.agents', 'AGENTS.md')))
for (const path of sourceImports) {
  if (!claudeImports.includes(path)) fail(`CLAUDE.md가 원본 규칙을 가져오지 않습니다: ${path}`)
}

// 3. 스킬 링크
const sourceSkills = readdirSync(at('.agents', 'skills'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
for (const name of sourceSkills) {
  const skillMd = read(at('.agents', 'skills', name, 'SKILL.md'))
  const fm = frontmatter(skillMd)
  if (!new RegExp(`^name:\\s*['"]?${name}['"]?\\s*$`, 'm').test(fm)) {
    fail(`스킬 name이 디렉터리 이름과 다릅니다: ${name}`)
  }
  if (!/^description:\s*\S/m.test(fm)) fail(`스킬 description이 없습니다: ${name}`)
  if (!isLinkInto(at('.claude', 'skills', name), at('.agents', 'skills'))) {
    fail(`.claude/skills/${name} 링크가 없거나 .agents/skills를 가리키지 않습니다`)
  }
}
const linkedSkills = existsSync(at('.claude', 'skills')) ? readdirSync(at('.claude', 'skills')) : []
for (const name of linkedSkills) {
  if (!sourceSkills.includes(name)) fail(`원본이 없는 Claude 스킬 링크가 있습니다: .claude/skills/${name}`)
}

// 4. 조건부 규칙 링크
const linkedRules = existsSync(at('.claude', 'rules')) ? readdirSync(at('.claude', 'rules')) : []
for (const name of linkedRules) {
  const linkPath = at('.claude', 'rules', name)
  if (!isLinkInto(linkPath, at('.agents', 'rules'))) {
    fail(`.claude/rules/${name}가 .agents/rules 원본을 가리키지 않습니다`)
    continue
  }
  const fm = frontmatter(read(linkPath))
  const paths = yamlList(fm, 'paths')
  if (paths.length === 0) {
    fail(`.claude/rules/${name}에 paths frontmatter가 없어 항상 로드됩니다`)
    continue
  }
  for (const glob of paths) {
    if (!existsSync(at(staticPrefix(glob)))) {
      fail(`.claude/rules/${name}의 paths가 없는 경로를 가리킵니다: ${glob}`)
    }
  }
  const globs = globList(fm)
  if (globs.length > 0 && JSON.stringify([...globs].sort()) !== JSON.stringify([...paths].sort())) {
    fail(`.claude/rules/${name}의 paths와 Antigravity globs 범위가 다릅니다`)
  }
}

// 5. MCP 서버 정의 일치
const agyServers = parseJsonc(read(at('.agents', 'settings.json'))).mcpServers ?? {}
const claudeServers = JSON.parse(read(at('.mcp.json')) || '{}').mcpServers ?? {}
if (JSON.stringify(agyServers) !== JSON.stringify(claudeServers)) {
  fail('.mcp.json과 .agents/settings.json의 mcpServers가 다릅니다')
}

if (process.exitCode) process.exit(process.exitCode)
console.log(
  `✓ Claude Code: 규칙 ${claudeImports.length}개 import, 스킬 ${sourceSkills.length}개 링크, 조건부 규칙 ${linkedRules.length}개, MCP 설정 일치를 확인했습니다.`,
)
