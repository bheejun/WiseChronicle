// eslint-suppressions.json is the legacy allowlist. It may only shrink relative to the base branch.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const file = 'eslint-suppressions.json'
const baseRef = process.env.LINT_BASE_REF || 'origin/main'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

function readBase() {
  const spec = `${baseRef}:frontend/${file}`
  try { return git('show', spec) } catch {}
  try { git('fetch', '--quiet', '--depth=1', 'origin', baseRef.replace(/^origin\//, '')); return git('show', spec) } catch {}
  return null
}

const current = JSON.parse(readFileSync(file, 'utf8'))
const baseText = readBase()
if (baseText === null) {
  console.log(`${file}: ${baseRef}에 아직 없어 비교를 건너뜁니다(이 파일을 처음 추가하는 변경).`)
  process.exit(0)
}
const base = JSON.parse(baseText)
const grown = []
for (const [path, rules] of Object.entries(current)) {
  for (const [rule, { count }] of Object.entries(rules)) {
    const allowed = base[path]?.[rule]?.count ?? 0
    if (count > allowed) grown.push(`${path} ${rule}: ${allowed} → ${count}`)
  }
}
if (grown.length) {
  console.error(`${file}(레거시 허용 목록)는 줄어들기만 해야 합니다. ${baseRef}보다 늘어난 항목:\n  ${grown.join('\n  ')}\n새 위반은 허용 목록에 넣지 말고 코드를 고치세요. 에러 메시지가 대신 쓸 컴포넌트나 토큰을 알려 줍니다.`)
  process.exit(1)
}
console.log(`${file}: ${baseRef} 대비 늘어난 항목 없음.`)
