// Browser checks for every screen, in light and dark at 1440px and 390px. See ui-checks/README.md.
import { launch, baseUrl, outDir } from './lib.mjs'
import * as suites from './suites.mjs'

const wanted = process.argv.slice(2)
const selected = Object.entries(suites).filter(([name]) => !wanted.length || wanted.includes(name))
if (!selected.length) throw new Error(`알 수 없는 묶음: ${wanted.join(', ')}. 가능한 값: ${Object.keys(suites).join(', ')}`)

console.log(`UI checks against ${baseUrl}, screenshots in ${outDir}/`)
const browser = await launch()
try {
  for (const [name, run] of selected) {
    console.log(name)
    await run(browser)
  }
} finally {
  await browser.close()
}
console.log('ui checks passed')
