import { assert, eachCombination, goTab, login, signIn, switchProject } from './lib.mjs'

const tabs = ['이력 타임라인', '데이터 원천', '대상 매핑', '대상 타임라인', '플랫폼 저널']

export async function shell(browser) {
  await eachCombination(browser, 'shell', async s => {
    const { page, device, scheme } = s
    await signIn(page)
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), scheme === 'dark', 'system theme applied')
    await s.shot('home')
    for (const tab of tabs) {
      await goTab(s, tab)
      const crumb = await page.getByRole('navigation', { name: '현재 위치' }).innerText()
      assert.ok(crumb.includes(tab.split(' ')[0]), `breadcrumb shows ${tab}`)
      assert.equal(await s.overflow(), 0, `no horizontal overflow on ${tab}`)
    }
    await s.openNav()
    await page.getByRole('button', { name: '프로젝트 선택' }).click()
    const items = page.getByRole('menuitemcheckbox')
    assert.ok(await items.count() >= 2, 'project switcher lists projects')
    const target = (await items.nth(1).innerText()).trim().split('\n')[0]
    await items.nth(1).click()
    await page.waitForTimeout(600)
    assert.ok((await page.getByRole('navigation', { name: '현재 위치' }).innerText()).includes(target), 'switched project shows in breadcrumb')

    await s.openNav()
    await page.getByRole('button', { name: '프로젝트 선택' }).click()
    await page.getByRole('menuitem', { name: /프로젝트 만들기/ }).click()
    await page.getByRole('dialog', { name: '프로젝트 만들기' }).waitFor()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    assert.equal(await page.getByRole('dialog').count(), 0, 'create-project dialog closes on Esc')

    await s.openNav()
    await page.getByRole('button', { name: /bheejun|관리자/ }).last().click()
    const other = scheme === 'dark' ? '라이트' : '다크'
    await page.getByRole('menuitemradio', { name: other }).click()
    await page.keyboard.press('Escape')
    await page.reload()
    await page.getByRole('heading', { level: 1 }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), other === '다크', 'theme choice survives reload')

    if (device === 'desktop') {
      await page.getByRole('button', { name: '메뉴 열기' }).click()
      await page.getByRole('navigation', { name: '주 메뉴' }).getByRole('button', { name: /데이터 원천/ }).hover()
      await page.getByRole('tooltip').waitFor({ timeout: 3000 })
      await page.getByRole('button', { name: '메뉴 열기' }).click()
    }
  })
}

export async function content(browser) {
  await eachCombination(browser, 'content', async s => {
    const { page, device } = s
    await signIn(page)
    await page.getByRole('button', { name: /reported|entry|observed|arrival/ }).first().click()
    if (device === 'mobile') {
      const sheet = page.getByRole('dialog', { name: '기록 상세' })
      await sheet.waitFor()
      await s.shot('detail')
      await sheet.getByRole('button', { name: '상세 닫기' }).click()
    } else {
      await page.getByRole('heading', { name: '기록 상세' }).waitFor()
      await s.shot('detail')
      await page.getByRole('button', { name: '상세 닫기' }).click()
    }
    await goTab(s, '데이터 원천')
    await page.getByRole('table').waitFor()
    assert.ok(await page.getByRole('row').count() > 1, 'jobs table has rows')
    await s.shot('sources', true)
    assert.equal(await s.overflow(), 0, 'sources overflow')
    await goTab(s, '플랫폼 저널')
    await page.locator('details summary').first().click()
    assert.ok(await page.locator('details[open]').count() >= 1, 'journal row expands')
    await s.shot('journal')
    await page.getByRole('button', { name: '원천 연결' }).first().click()
    assert.ok(await page.getByRole('dialog').getByLabel('이름', { exact: true }).isVisible(), 'source dialog opens')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    assert.equal(await page.getByRole('dialog').count(), 0, 'source dialog closes')
  })
}

export async function mapping(browser) {
  await eachCombination(browser, 'mapping', async s => {
    const { page, device } = s
    await signIn(page)
    await switchProject(s, /대상 매핑/)
    await goTab(s, '대상 매핑')
    const rows = page.locator('[data-slot=mapping-row]')
    await rows.first().waitFor()
    const total = await rows.count()
    await s.shot('list', true)
    const filters = page.getByRole('group', { name: '연결 상태 필터' })
    await filters.getByRole('button', { name: '승인' }).click()
    await page.waitForResponse(r => r.url().includes('status=APPROVED'))
    await page.waitForTimeout(400)
    assert.equal(await filters.getByRole('button', { name: '승인' }).getAttribute('aria-pressed'), 'true', 'filter pressed')
    assert.ok(await rows.count() > 0 && await rows.count() <= total, 'filter narrows the list')
    await rows.first().click()
    const review = device === 'mobile' ? page.getByRole('dialog', { name: '연결 근거 검토' }) : page.locator('section').filter({ has: page.getByRole('heading', { name: /연결 근거 검토/ }) })
    await review.waitFor()
    await page.getByText('관측 내용').first().waitFor()
    await s.shot('review', device !== 'mobile')
    await review.getByRole('button', { name: '연결 철회' }).click()
    assert.ok(await review.getByLabel(/철회 이유 · 검토한 버전 v\d+/).isVisible(), 'decision form')
    assert.ok(await review.getByRole('button', { name: '철회 확정' }).isDisabled(), 'confirm disabled until a reason is given')
    await review.getByRole('button', { name: '취소' }).click()
    await review.getByRole('button', { name: '연결 검토 닫기' }).click()
    await page.waitForTimeout(400)
    await filters.getByRole('button', { name: '전체' }).click()
    await page.getByRole('button', { name: '연결 제안 만들기' }).click()
    await page.getByLabel('DB 식별자 원천').waitFor()
    const option = page.locator('button[aria-pressed]', { hasText: 'O-123' }).first()
    await option.click()
    await page.waitForTimeout(500)
    assert.equal(await option.getAttribute('aria-pressed'), 'true', 'identifier selectable')
    assert.ok(await page.getByRole('button', { name: '연결 제안 저장' }).isDisabled(), 'save disabled without a log choice')
    assert.equal(await s.overflow(), 0, 'no overflow')
  })
}

export async function entity(browser) {
  await eachCombination(browser, 'entity', async s => {
    const { page, device } = s
    await signIn(page)
    await switchProject(s, /대상 매핑/)
    await goTab(s, '대상 타임라인')
    const picker = page.getByLabel('대상 식별자')
    await picker.waitFor()
    await page.waitForTimeout(600)
    const entities = await picker.locator('option').evaluateAll(os => os.map(o => o.value).filter(Boolean))
    assert.ok(entities.length, 'the project has entities')
    await picker.selectOption(entities[0])
    const boxes = page.getByRole('checkbox')
    await boxes.first().waitFor()
    await boxes.first().click()
    await page.getByText(/선택한 1개 기록 라벨링/).waitFor()
    assert.ok(await page.getByLabel('적용할 라벨').isVisible(), 'label select appears after selection')
    await s.shot('selected', true)
    await page.getByRole('button', { name: /reported|entry|observed|failed|arrival/ }).first().click()
    if (device === 'mobile') {
      const sheet = page.getByRole('dialog', { name: '기록과 원본 근거' })
      await sheet.waitFor()
      await sheet.getByRole('button', { name: '대상 기록 상세 닫기' }).click()
    } else {
      await page.getByRole('button', { name: '대상 기록 상세 닫기' }).waitFor()
    }
    assert.equal(await s.overflow(), 0, 'no overflow')
  })
}

export async function account(browser) {
  await eachCombination(browser, 'account', async s => {
    const { page, device } = s
    await login(page, 'wrong-password-for-ui-check')
    await page.getByRole('alert').waitFor()
    await s.shot('login-error')
    await signIn(page)
    if (device === 'mobile') await page.getByRole('button', { name: '메뉴 열기' }).click()
    await page.getByRole('button', { name: /bheejun|관리자/ }).last().click()
    await page.getByRole('menuitem', { name: '계정·권한' }).click()
    const panel = page.getByRole('dialog', { name: '계정과 프로젝트 권한' })
    await panel.waitFor()
    assert.equal(await panel.getAttribute('aria-modal'), 'true', 'aria-modal')
    const list = await panel.getByRole('tablist').boundingBox()
    const tab = await panel.getByRole('tab').first().boundingBox()
    assert.ok(list.height < tab.height * 1.6, 'tabs stay on one line')
    await s.shot('panel')
    await page.mouse.click(5, 400)
    await page.waitForTimeout(300)
    assert.equal(await panel.count(), 1, 'outside click keeps the panel open')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    assert.equal(await page.getByRole('dialog').count(), 0, 'Esc closes the panel')
  })
}
