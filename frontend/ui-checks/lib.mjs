import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

export { assert }
export const baseUrl = process.env.UI_CHECK_URL || 'http://127.0.0.1:5175/'
export const outDir = process.env.UI_CHECK_OUT || 'ui-check-output'
const username = process.env.WC_TEST_USER || 'bheejun'
const password = process.env.WC_TEST_PASSWORD
if (!password) throw new Error('WC_TEST_PASSWORD가 없습니다. README의 "검증과 예제 데이터"에 있는 export 명령으로 설정하세요.')

export const devices = [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]
export const schemes = ['light', 'dark']

// A locally installed Chrome or Edge, so no browser download is needed (works offline).
export function launch() {
  const executablePath = process.env.UI_CHECK_BROWSER
  return chromium.launch(executablePath ? { executablePath } : { channel: process.env.UI_CHECK_CHANNEL || 'chrome' })
}

// One page per device and color scheme, with write-request and page-error tracking.
export async function session(browser, device, viewport, scheme) {
  const context = await browser.newContext({ viewport, colorScheme: scheme, isMobile: device === 'mobile', hasTouch: device === 'mobile', locale: 'ko-KR', timezoneId: 'Asia/Seoul' })
  const page = await context.newPage()
  const writes = [], errors = []
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method()) && !r.url().includes('/auth/')) writes.push(`${r.method()} ${r.url()}`) })
  page.on('pageerror', e => errors.push(e.message))
  mkdirSync(outDir, { recursive: true })
  return {
    page,
    shot: async (suite, name, fullPage = false) => { await page.waitForTimeout(500); await page.screenshot({ path: `${outDir}/${suite}-${scheme}-${device}-${name}.png`, fullPage }) },
    openNav: async () => { if (device === 'mobile') await page.getByRole('button', { name: '메뉴 열기' }).click() },
    overflow: () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    finish: async () => {
      assert.deepEqual(writes, [], 'no write requests')
      assert.deepEqual(errors, [], 'no page errors')
      await context.close()
    },
  }
}

export async function login(page, pass = password) {
  await page.goto(baseUrl)
  await page.locator('input[name=username]').fill(username)
  await page.locator('input[name=password]').fill(pass)
  await page.getByRole('button', { name: '로그인' }).click()
}

export async function signIn(page) {
  await login(page)
  await page.getByRole('heading', { level: 1 }).waitFor()
}

export async function goTab(s, tab) {
  await s.openNav()
  await s.page.getByRole('navigation', { name: '주 메뉴' }).getByRole('button', { name: new RegExp(tab) }).click()
  await s.page.waitForTimeout(600)
}

export async function switchProject(s, name) {
  await s.openNav()
  await s.page.getByRole('button', { name: '프로젝트 선택' }).click()
  await s.page.getByRole('menuitemcheckbox', { name }).click()
  await s.page.waitForTimeout(600)
}

// Runs a suite body for every device and color scheme combination.
export async function eachCombination(browser, suite, body) {
  for (const [device, viewport] of devices) {
    for (const scheme of schemes) {
      const s = await session(browser, device, viewport, scheme)
      await body({ ...s, device, scheme, shot: (name, full) => s.shot(suite, name, full) })
      await s.finish()
      console.log(`  ${suite} ${scheme} ${device} ok`)
    }
  }
}
