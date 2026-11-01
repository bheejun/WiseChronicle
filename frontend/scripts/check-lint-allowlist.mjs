// eslint-suppressions.json is the legacy allowlist and it is retired: an absent file means nothing is allowed.
// A change may only shrink it relative to the base branch, so re-adding the file with entries fails.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const file = 'eslint-suppressions.json'
const baseRef = process.env.LINT_BASE_REF || 'origin/main'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

const hasRef = ref => { try { git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`); return true } catch { return false } }

// Without a readable base, compare against an empty allowlist: any entry fails.
function readBase() {
  let ref = baseRef
  if (!hasRef(ref)) {
    // Only fetch a missing ref. --depth would turn a full clone (and every worktree sharing it) into a shallow one, so keep it to clones that are already shallow, like CI checkouts.
    const shallow = git('rev-parse', '--is-shallow-repository').trim() === 'true'
    try { git('fetch', '--quiet', ...(shallow ? ['--depth=1'] : []), 'origin', baseRef.replace(/^origin\//, '')) } catch { return null }
    ref = hasRef(baseRef) ? baseRef : 'FETCH_HEAD'
  }
  try { return git('show', `${ref}:frontend/${file}`) } catch { return null }
}

function readCurrent() {
  try { return readFileSync(file, 'utf8') } catch { return null }
}

const parse = text => (text === null ? {} : JSON.parse(text))
const current = parse(readCurrent())
const base = parse(readBase())
const grown = []
for (const [path, rules] of Object.entries(current)) {
  for (const [rule, { count }] of Object.entries(rules)) {
    const allowed = base[path]?.[rule]?.count ?? 0
    if (count > allowed) grown.push(`${path} ${rule}: ${allowed} → ${count}`)
  }
}
if (grown.length) {
  console.error(`${file}(레거시 허용 목록)는 비어 있어야 하고 늘어나서는 안 됩니다. ${baseRef}보다 늘어난 항목:\n  ${grown.join('\n  ')}\n새 위반은 허용 목록에 넣지 말고 코드를 고치세요. 에러 메시지가 대신 쓸 컴포넌트나 토큰을 알려 줍니다.`)
  process.exit(1)
}
console.log(`${file}: ${baseRef} 대비 늘어난 항목 없음.`)
