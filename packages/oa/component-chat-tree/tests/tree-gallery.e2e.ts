/**
 * The tree's gallery in a real browser (headless): each scene of gallery/scenes.client.ts drawn by the real tab body, shot at
 * 1440 × 900 and 2× like the draft's pages, with the draft's sizes pinned by geometry (对话规格 3.2: a row 28 high,
 * round 8, the words' column at 36, hover buttons 22, the detail card 260 wide, the narrow tree's rules at ≤ 260). The
 * shots go to OA_TREE_SHOTS for laying beside the draft; the page itself is built in memory and is no part of src.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO_ROOT = join(import.meta.dirname, '../../../..')
const ENTRY = join(import.meta.dirname, 'gallery/gallery.client.tsx')
/** Where the shots go; the parallel-check script reads them from there. */
const SHOTS = process.env.OA_TREE_SHOTS ?? '/tmp/oa-0316/tree/raw'
/** 2026-12-20 12:00 local: the page's clock stands here, and the scenes count their times back from it. */
const GALLERY_NOW = new Date(2026, 11, 20, 12, 0).getTime()
const PAGE = { width: 1440, height: 900 } as const
const DPR = 2
const GALLERY_URL = 'http://tree-gallery.test/'
/** The detail card shows after the pointer rests this long (3.4); the test waits a little past it. */
const DETAIL_REST_MS = 650
const REST_MARGIN_MS = 200

let browser: Browser | undefined
let html = ''

async function buildGallery(): Promise<string> {
  const result = await build({
    configFile: false,
    root: join(import.meta.dirname, '..'),
    logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(REPO_ROOT, 'tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: { entry: ENTRY, name: 'TreeGallery', formats: ['iife'] } },
  })
  if ('on' in result) throw new Error('expected an in-memory build, not a watcher')
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
  const script = outputs.flatMap(output => output.type === 'chunk' ? [output.code] : []).join('\n')
  const css = outputs.flatMap((output) => {
    if (output.type !== 'asset' || !output.fileName.endsWith('.css')) return []
    return [typeof output.source === 'string' ? output.source : new TextDecoder().decode(output.source)]
  }).join('\n')
  return `<!doctype html><html><head><style>*,*::before,*::after{box-sizing:border-box}${css}</style></head>`
    + `<body style="margin:0;background:var(--dsw-alias-bg-base);-webkit-font-smoothing:antialiased"><div id="root"></div><script>${script}</script></body></html>`
}

async function openScene(name: string): Promise<Page> {
  if (browser === undefined) throw new Error('no browser')
  const page = await browser.newPage({ viewport: PAGE, deviceScaleFactor: DPR, colorScheme: 'dark' })
  const errors: string[] = []
  page.on('pageerror', (error) => { errors.push(error.message) })
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.clock.setFixedTime(GALLERY_NOW)
  // Served from an address of its own: a blank page may not read the storage the drawn parts look into.
  const body = html.replace('<script>', `<script>window.__TREE_SCENE__=${JSON.stringify(name)}</script><script>`)
  await page.route(GALLERY_URL, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body }))
  await page.goto(GALLERY_URL)
  await page.waitForFunction('window.oaTreeGallery !== undefined').catch((reason: unknown) => {
    throw new Error(`the gallery did not draw ${name}: ${errors.join(' | ') || String(reason)}`)
  })
  expect(errors).toEqual([])
  return page
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ animations: 'disabled', path: join(SHOTS, `gallery-${name}.png`) })
}

const rowNamed = (page: Page, title: string): Locator => page.locator('[data-key]', { hasText: title }).first()

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('not drawn')
  return box
}

beforeAll(async () => {
  html = await buildGallery()
  const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
  browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
})

afterAll(async () => {
  await browser?.close()
})

describe('main list (图 01)', () => {
  it('draws sections, projects and conversations at v1 sizes, folding a project by a real click', async () => {
    const page = await openScene('01-主列表')
    await rowNamed(page, 'web-app').click()
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    const conversation = await boxOf(rowNamed(page, '迁移会话表'))
    expect(await rowNamed(page, '迁移会话表').evaluate(el => getComputedStyle(el).columnGap)).toBe('10px')
    expect(conversation.height).toBe(28)
    const tree = page.locator('[data-gallery-scene] > div').first()
    expect((await boxOf(tree)).height).toBe((await boxOf(page.locator('[data-gallery-scene]'))).height)
    const dot = rowNamed(page, '补会话过期的测试').getByRole('img', { name: '运行中' })
    const [dotBox, iconBox] = [await boxOf(dot), await boxOf(dot.locator('..'))]
    expect([dotBox.width, dotBox.height]).toEqual([7, 7])
    // The dot hangs 3 past the icon's right edge and 2 below it.
    expect([dotBox.x + 7 - iconBox.x - iconBox.width, dotBox.y + 7 - iconBox.y - iconBox.height]).toEqual([3, 2])
    const project = await boxOf(rowNamed(page, 'acme-api'))
    const projectTitle = await boxOf(rowNamed(page, 'acme-api').locator('span', { hasText: 'acme-api' }))
    // The words' column: left pad 10, icon 16, gap 10 (3.2); a conversation under a project starts its icon there.
    expect(Math.round(projectTitle.x - project.x)).toBe(36)
    const icon = await boxOf(rowNamed(page, '迁移会话表').locator('span').nth(1))
    expect(Math.round(icon.x - conversation.x)).toBe(36)
    await expect.poll(() => rowNamed(page, '显示更多').textContent()).toContain('4')
    expect(await page.getByRole('button', { name: /已归档|显示和筛选|搜索/ }).count()).toBe(3)
    expect(await page.getByRole('button', { name: '已归档' }).textContent()).toBe('3')
    await shoot(page, '01-主列表')
    await page.close()
  })

  it('shows archive, more and the detail card (图 04)', async () => {
    const page = await openScene('04-悬停')
    const row = rowNamed(page, '查限流顺序')
    await row.hover()
    expect(await row.locator('button:visible').count()).toBe(2)
    await row.click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    expect(await page.getByRole('menuitem', { name: /分叉/ }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    await row.hover()
    await page.waitForTimeout(DETAIL_REST_MS + REST_MARGIN_MS)
    const card = page.locator('[role="tooltip"]', { hasText: '对话 ID' })
    const detailBox = await boxOf(card)
    const treeBox = await boxOf(page.locator('[data-oa-card]'))
    expect(detailBox.width).toBe(260)
    expect(Math.round(detailBox.x - treeBox.x - treeBox.width)).toBe(18)
    expect(Math.round((await boxOf(row)).y - detailBox.y)).toBe(40)
    await shoot(page, '04-悬停')
    await page.close()
  })
})

describe('states (图 03)', () => {
  it('marks each state on the icon, and a folded header with the most pressing inside it', async () => {
    const page = await openScene('03-状态五档')
    await rowNamed(page, 'web-app').click()
    await rowNamed(page, '对话').click()
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    const stateOf = (title: string) => rowNamed(page, title).locator('[role="img"]').getAttribute('aria-label')
    await expect.poll(() => stateOf('迁移会话表')).toBe('需要输入')
    await expect.poll(() => stateOf('把 Redis 客户端换成连接池')).toBe('失败')
    await expect.poll(() => stateOf('补会话过期的测试')).toBe('运行中')
    await expect.poll(() => stateOf('整理发版说明')).toBe('待查看')
    expect(await rowNamed(page, '查限流顺序').locator('[role="img"]').count()).toBe(0)
    expect(await page.locator('[data-unread=true]').allTextContents()).toEqual(['整理发版说明'])
    await expect.poll(() => stateOf('web-app')).toBe('需要输入')
    await expect.poll(() => stateOf('对话')).toBe('待查看')
    await shoot(page, '03-状态五档')
    await page.close()
  })
})

describe('empty and loading (图 02, 19)', () => {
  for (const name of ['02-新树', '19-启动中', '19-连不上']) {
    it(`draws ${name}`, async () => {
      const page = await openScene(name)
      await page.waitForTimeout(DETAIL_REST_MS)
      const create = page.getByRole('button', { name: '新对话', exact: true })
      expect(await create.isVisible()).toBe(true)
      expect(await create.isEnabled()).toBe(name === '02-新树')
      if (name === '19-连不上') {
        expect(await create.locator('..').evaluate(node => getComputedStyle(node).opacity)).toBe('1')
        expect(await create.evaluate(node => getComputedStyle(node).cursor)).toBe('default')
        const body = page.locator('[data-dim="true"]')
        expect(await body.evaluate(node => getComputedStyle(node).opacity)).toBe('0.45')
        expect(await body.evaluate(node => getComputedStyle(node).pointerEvents)).toBe('none')
        expect(await page.getByRole('button', { name: '立即重试' }).isEnabled()).toBe(true)
      }
      if (name === '19-启动中') {
        await expect.poll(() => page.locator('[data-skeleton]').count()).toBe(6)
        expect(await page.getByText(/暂无项目|暂无对话/).count()).toBe(0)
        expect(await page.locator('[data-key]').count()).toBe(0)
      }
      await shoot(page, name)
      await page.close()
    })
  }
})

describe('narrow tree (图 20)', () => {
  it('hides times at 260', async () => {
    const page = await openScene('20-窄卡260')
    await expect.poll(() => page.locator('[data-time]').first().isVisible()).toBe(false)
    const row = rowNamed(page, '查限流顺序')
    await row.hover()
    await expect.poll(() => row.locator('button:visible').count()).toBe(1)
    // The draft's 260 card rests on a running conversation (图 20).
    await rowNamed(page, '补会话过期的测试').hover()
    await shoot(page, '20-窄卡260')
    await page.close()
  })

  it('keeps times at 330', async () => {
    const page = await openScene('20-卡330')
    await expect.poll(() => page.locator('[data-time]').first().isVisible()).toBe(true)
    const row = rowNamed(page, '查限流顺序')
    await row.hover()
    await expect.poll(() => row.locator('button:visible').count()).toBe(2)
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    await shoot(page, '20-卡330')
    await page.close()
  })
})

describe('project hover (图 09)', () => {
  it('shows ✎ on a project, and after resting its whole path and when it was made', async () => {
    const page = await openScene('09-悬停项目')
    await rowNamed(page, 'web-app').click()
    const project = rowNamed(page, 'acme-api')
    await project.hover()
    await expect.poll(() => project.locator('button:visible').count()).toBe(2)
    const tip = page.locator('[role="tooltip"]', { hasText: '~/code/acme-api' })
    await tip.waitFor()
    const tipBox = await boxOf(tip)
    const projectBox = await boxOf(project)
    expect(Math.round(tipBox.x - projectBox.x)).toBe(120)
    expect(Math.round(tipBox.y - projectBox.y)).toBe(30)
    expect(await tip.evaluate(node => getComputedStyle(node).fontFamily)).toContain('system-ui')
    expect(await tip.textContent()).toContain('创建于 12-03 14:20')
    await shoot(page, '09-悬停项目')
    await page.close()
  })
})

describe('keyboard (图 24)', () => {
  it('rings the keys\' row only once a key is pressed', async () => {
    const page = await openScene('24-键盘')
    const row = rowNamed(page, '迁移会话表')
    await row.click()
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    expect(await row.getAttribute('data-focused')).toBe('false')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => row.getAttribute('data-focused')).toBe('true')
    await expect.poll(() => row.getAttribute('data-lit')).toBe('true')
    await shoot(page, '24-键盘')
    await page.close()
  })
})

describe('directory interactions with the tree model', () => {
  it('shows a missing parent on root rows and allows restoring the archived one', async () => {
    const page = await openScene('16-上级已不存在')
    const active = rowNamed(page, '核对旧日志')
    expect(await active.getByText('上级已不存在').count()).toBe(1)
    const title = await boxOf(active.getByText('核对旧日志'))
    await shoot(page, '01-上级已不存在')
    await page.getByRole('button', { name: '已归档', exact: true }).click()
    const archived = rowNamed(page, '旧版限流方案')
    await archived.hover()
    expect((await boxOf(archived.getByText('旧版限流方案'))).x).toBe(title.x)
    expect(await archived.getByText('上级已不存在').isVisible()).toBe(true)
    expect(await archived.getByRole('button', { name: '恢复' }).isVisible()).toBe(true)
    await shoot(page, '16-上级已不存在')
    await page.close()
  })

  it('loads archived rows twelve at a time and returns on Escape', async () => {
    const page = await openScene('16-分页')
    const archive = page.getByRole('button', { name: '已归档', exact: true })
    expect(await archive.count()).toBe(1)
    await archive.click()
    const rows = page.getByText(/^记录 \d+$/)
    await expect.poll(() => rows.count()).toBe(12)
    await page.getByText('加载更多（还有 13 个）').click()
    await expect.poll(() => rows.count()).toBe(24)
    await page.getByText('加载更多（还有 1 个）').click()
    await expect.poll(() => rows.count()).toBe(25)
    expect(await rows.last().textContent()).toBe('记录 25')
    expect(await page.getByText(/加载更多/).count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => archive.count()).toBe(1)
    await page.close()
  })

  it('limits results, marks UTF-16 title ranges and excludes archived sessions', async () => {
    const page = await openScene('17-范围')
    const search = page.getByRole('button', { name: '搜索', exact: true })
    expect(await search.count()).toBe(1)
    await search.click()
    const input = page.getByRole('searchbox')
    await input.fill('话')
    await page.getByText('结果太多，再打几个字缩小范围').waitFor()
    await input.fill('会话')
    await expect.poll(() => rowNamed(page, '🚀会话和会话').locator('mark').allTextContents()).toEqual(['会话'])
    expect(await rowNamed(page, '🚀会话和会话').locator('mark').evaluate(el => el.previousSibling?.textContent)).toBe('🚀')
    await shoot(page, '17-首次命中')
    await input.fill('会话和')
    await expect.poll(() => page.locator('mark').allTextContents()).toEqual(['会话和'])
    await input.fill('会和')
    await page.getByText('没有找到「会和」').waitFor({ timeout: 2000 })
    await input.fill('c9e')
    await page.getByText('没有找到「c9e」').waitFor({ timeout: 2000 })
    await input.fill('c9e4')
    await rowNamed(page, '🚀会话和会话').waitFor()
    expect(await page.locator('mark').count()).toBe(0)
    await input.fill('21fa')
    await page.getByText('没有找到「21fa」').waitFor()
    await input.fill('old1')
    await page.getByText('没有找到「old1」').waitFor()
    await input.press('Escape')
    await expect.poll(() => input.inputValue()).toBe('')
    await input.blur()
    await expect.poll(() => search.count()).toBe(1)
    await page.close()
  })
})

describe('directory pages (14, 16, 17, 17b)', () => {
  it('only offers restore on the owner of an archived family', async () => {
    const page = await openScene('16-归档祖先')
    const root = rowNamed(page, '补会话过期的测试')
    const child = rowNamed(page, '测试员：跑端到端')
    const leaf = rowNamed(page, '整理失败用例')
    const count = await boxOf(rowNamed(page, '审查员：看 diff').getByText('1', { exact: true }))
    expect([count.width, count.height]).toEqual([16, 16])
    expect(await rowNamed(page, '旧版限流方案').textContent()).toContain('1 小时前归档')
    const before = await boxOf(leaf.getByText('整理失败用例'))
    const parent = await boxOf(child.getByText('测试员：跑端到端'))
    expect(before.x - parent.x).toBeCloseTo(14, 0)
    await root.hover()
    expect(await root.getByRole('button', { name: '恢复' }).count()).toBe(1)
    await leaf.hover()
    expect(await leaf.getByRole('button', { name: '恢复' }).count()).toBe(0)
    await page.getByText('要恢复请恢复上级对话「补会话过期的测试」').waitFor({ timeout: 3000 })
    await shoot(page, '16-归档祖先')
    await page.close()
  })
  it('shows a separately archived parent with its inherited child', async () => {
    const page = await openScene('30d-单独归档')
    await rowNamed(page, '列出写入的调用点').hover()
    await page.getByText('要恢复请恢复它的父对话「找会话写入点」').waitFor({ timeout: 3000 })
    await shoot(page, '30d-单独归档')
    await page.close()
  })
  it('omits restore and unavailable detach below an archived ancestor', async () => {
    const page = await openScene('30e-父已归档')
    const separate = rowNamed(page, '找会话写入点')
    expect(await separate.textContent()).toContain('单独归档')
    await separate.hover()
    const hint = page.getByRole('tooltip')
    await hint.waitFor({ timeout: 3000 })
    expect(await hint.textContent()).toBe('父已归档要恢复请恢复它的父对话「补会话过期的测试」')
    await separate.click({ button: 'right' })
    await page.getByText('打开对话', { exact: true }).waitFor()
    expect(await page.getByRole('menuitem', { name: /恢复|变成独立/ }).count()).toBe(0)
    await page.keyboard.press('Escape')
    const leaf = rowNamed(page, '审查员：看 diff')
    await leaf.click({ button: 'right', position: { x: 200, y: 24 } })
    await page.getByRole('menuitem', { name: /打开对话/ }).waitFor({ timeout: 3000 })
    expect(await page.getByRole('menuitem', { name: /恢复|变成独立/ }).count()).toBe(0)
    expect(await page.getByRole('menuitem', { name: /拷贝/ }).getAttribute('aria-haspopup')).toBe('menu')
    await shoot(page, '30e-父已归档')
    await page.close()
  })
  it.each(['17-搜索', '17-右键', '17-没命中'])('draws search results for %s', async (name) => {
    const page = await openScene(name)
    const input = page.getByRole('searchbox')
    expect(await input.count()).toBe(1)
    expect((await boxOf(input.locator('..'))).height).toBe(28)
    if (name === '17-没命中') {
      expect(await page.getByText('没有找到「zzz」').count()).toBe(1)
    } else {
      const matches = page.locator('mark')
      expect(await matches.allTextContents()).toEqual(Array.from({ length: name === '17-搜索' ? 3 : 2 }, () => '会话'))
      expect(await matches.first().evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(209, 154, 102, 0.32)')
      if (name === '17-搜索') {
        const child = rowNamed(page, '核对会话限流')
        expect(await child.textContent()).toContain('调研员：读旧实现 › ')
        expect(await child.textContent()).not.toContain('查限流顺序')
        await child.hover()
        await page.getByText(/查限流顺序 › 调研员：读旧实现 › 核对会话限流/).waitFor()
      } else {
        await rowNamed(page, '迁移会话表').click({ button: 'right', position: { x: 160, y: 24 } })
        await page.getByRole('menu').first().waitFor()
        expect(await page.getByRole('menuitem', { name: /拷贝/ }).getAttribute('aria-haspopup')).toBe('menu')
        expect(await page.getByRole('menuitem', { name: /选择|分叉/ }).count()).toBe(0)
      }
    }
    await shoot(page, name)
    await page.close()
  })

  it.each(['16-已归档', '16-只看项目', '16-空'])('draws the archive page for %s', async (name) => {
    const page = await openScene(name)
    expect(await page.getByRole('button', { name: /已归档 .* 个/ }).count()).toBe(1)
    if (name === '16-空') expect(await page.getByText('没有归档的对话').count()).toBe(1)
    else {
      await page.getByText('昨天归档', { exact: true }).waitFor()
      expect(await rowNamed(page, '旧版限流方案').textContent()).toContain('刚刚归档')
      expect(await rowNamed(page, '接口超时统一').textContent()).toContain('3 天前归档')
      if (name === '16-只看项目') expect((await boxOf(page.getByText('只看 acme-api').locator('..'))).height).toBe(20)
      else {
        await rowNamed(page, '接口超时统一').click({ button: 'right', position: { x: 200, y: 24 } })
        await page.getByText('打开对话').waitFor()
        expect(await page.getByRole('menuitem', { name: /删除/ }).count()).toBe(0)
        await rowNamed(page, '试 Redis 集群').hover()
      }
    }
    await shoot(page, name)
    await page.close()
  })

  it.each(['17b-显示', '14-手动'])('shows the active preference for %s', async (name) => {
    const page = await openScene(name)
    await page.getByRole('button', { name: '显示和筛选' }).click()
    const group = name === '17b-显示'
    await page.getByText(group ? '分组' : '排序', { exact: true }).hover()
    const checked = page.getByText(group ? '按位置' : '手动', { exact: true })
    await checked.waitFor()
    expect(await checked.locator('..').getAttribute('aria-checked')).toBe('true')
    const menus = page.getByRole('menu')
    await menus.evaluateAll(nodes => Promise.all(nodes.flatMap(node => node.getAnimations().map(animation => animation.finished))))
    const top = await boxOf(page.getByRole('button', { name: '显示和筛选' }).locator('..'))
    const main = await boxOf(menus.first())
    const sub = await boxOf(menus.last())
    expect([main.x - top.x, main.y - top.y]).toEqual([260, 30])
    // The menus are as wide as their words, so a gap measured in layout pixels ends a fraction off.
    expect([Math.round(sub.x - main.x - main.width), sub.y - main.y]).toEqual([6, group ? 0 : 32])
    expect(main.width).toBeLessThan(200)
    expect(sub.width).toBeLessThan(160)
    await checked.hover()
    await shoot(page, name)
    await page.close()
  })
  it('draws the filtered status groups in model order', async () => {
    const page = await openScene('17b-状态')
    for (const title of ['置顶', '需要输入', '失败', '待查看', '运行中', '已完成']) {
      expect(await page.getByText(title, { exact: true }).count()).toBe(1)
    }
    await shoot(page, '17b-状态')
    await page.close()
  })
})

describe('project and section menus (图 06)', () => {
  for (const [title, action] of [
    ['项目', '添加项目…'], ['对话', '新建对话（不放项目）'], ['置顶', '全部取消置顶'], ['acme-api', '重新指定目录位置…'],
  ] as const) {
    it(`opens the ${title} menu with eligible commands`, async () => {
      const missing = title === 'acme-api'
      const page = await openScene(missing ? '06-失效目录' : '01-主列表')
      await page.getByText(title, { exact: true }).first().click({ button: 'right' })
      const menu = page.getByRole('menu')
      await menu.getByText(action, { exact: true }).waitFor({ timeout: 3000 })
      if (missing) {
        expect(await menu.getByRole('menuitem').count()).toBe(3)
        expect(await menu.getByText('拷贝路径', { exact: true }).count()).toBe(1)
      }
      await shoot(page, '06-' + title)
      await page.close()
    })
  }
})

for (const name of ['18-宽卡', '18-窄卡']) {
  it(`renders an inline plugin badge only with room in ${name}`, async () => {
    const page = await openScene(name)
    const badge = page.locator('[data-plugin-badge]')
    await expect.poll(() => badge.count()).toBe(1)
    expect(await badge.isVisible()).toBe(name === '18-宽卡')
    await shoot(page, name)
    await page.close()
  })
}

describe('batch three', () => {
  it('keeps project drags in the tree and highlights only the project group (图 07)', async () => {
    const page = await openScene('07-项目')
    const source = rowNamed(page, 'acme-api')
    const target = rowNamed(page, 'web-app')
    await source.click()
    await target.click()
    await rowNamed(page, 'billing').click()
    await page.mouse.move(0, 0)
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer })
    expect(await dataTransfer.evaluate(data => [...data.types])).toEqual([])
    const box = await boxOf(target)
    const at = { dataTransfer, clientY: box.y + box.height - 1 }
    await target.dispatchEvent('dragover', at)
    await page.locator('[data-drop-edge=after]').waitFor({ timeout: 3000 })
    await shoot(page, '07-项目')
    await target.dispatchEvent('drop', at)
    await expect.poll(async () => (await boxOf(source)).y > (await boxOf(target)).y).toBe(true)
    await page.close()
    const folder = await openScene('07-投递')
    await rowNamed(folder, 'acme-api').click()
    await rowNamed(folder, 'web-app').click()
    await folder.mouse.move(0, 0)
    const transfer = await folder.evaluateHandle(() => {
      const data = new DataTransfer()
      const item = data.items.add(new File([], 'billing'))
      Object.defineProperty(item, 'webkitGetAsEntry', { value: () => ({ isDirectory: true }) })
      Object.defineProperty(window, '__DSH_HOST_PATHS__', { value: { pathFor: () => '/code/billing' } })
      return data
    })
    await rowNamed(folder, '项目').dispatchEvent('dragover', { dataTransfer: transfer })
    const highlight = folder.locator('[data-directory-target]')
    await highlight.waitFor({ timeout: 3000 })
    expect((await boxOf(highlight)).height).toBe(84)
    await shoot(folder, '07-投递')
    await folder.close()
  })

  it.each(['11-选择', '11-停止'])('keeps time and hides actions in %s', async (scene) => {
    const page = await openScene(scene)
    const rows = page.locator('[data-under-project=true]')
    await rows.first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /选择/ }).first().click({ timeout: 3000 })
    await rows.nth(1).click()
    if (scene === '11-停止') {
      await page.locator('[data-tone=selection]').getByRole('button', { name: '归档' }).click()
      await page.getByRole('button', { name: '停止并归档' }).waitFor({ timeout: 3000 })
    }
    const checked = page.locator('[data-checked=true]')
    await expect.poll(() => checked.count()).toBe(2)
    await checked.last().hover()
    await expect.poll(() => checked.last().evaluate(node => getComputedStyle(node).backgroundColor)).toMatch(/0[.]22/)
    if (scene === '11-选择') await checked.last().click({ button: 'right' })
    const footer = page.locator('[data-tone=selection], [role=group]').filter({ hasText: /已选|选中的/ }).last()
    const bounds = await boxOf(page.locator('[data-gallery-scene]'))
    const bottom = await boxOf(footer)
    expect(bounds.y + bounds.height - bottom.y - bottom.height).toBe(8)
    expect(await page.getByRole('menu').count()).toBe(0)
    expect(await checked.last().locator('[data-time]').isVisible()).toBe(true)
    expect(await checked.last().getByRole('button').count()).toBe(0)
    await shoot(page, scene)
    if (scene === '11-选择') {
      const retained = await checked.last().getAttribute('data-key')
      await footer.getByRole('button', { name: '归档' }).click()
      await page.getByRole('alert').waitFor({ timeout: 3000 })
      await expect.poll(() => checked.count()).toBe(1)
      expect(await checked.getAttribute('data-key')).toBe(retained)
      expect(await rowNamed(page, '迁移会话表').count()).toBe(0)
      await shoot(page, '11-部分失败')
    }
    await page.close()
  })

  it('captures the DOM source of the native Session drag image before the first frame (图 13)', async () => {
    const page = await openScene('14-拖动')
    await page.clock.install({ time: GALLERY_NOW })
    await page.clock.pauseAt(GALLERY_NOW + 1000)
    const source = rowNamed(page, '补会话过期的测试')
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer })
    const ghost = page.locator('[data-dragging] > div').last()
    expect((await boxOf(ghost)).height).toBe(28)
    expect(await ghost.evaluate(node => getComputedStyle(node).borderRadius)).toBe('8px')
    await shoot(page, '13-拖影来源')
    await page.clock.runFor(32)
    expect(await page.locator('[data-dragging] > div').count()).toBe(1)
    await source.dispatchEvent('dragend', { dataTransfer })
    await page.close()
  })

  it('drags a Session with an ID only, shows the correct edge and cancels (图 14)', async () => {
    const page = await openScene('14-拖动')
    const source = rowNamed(page, '迁移会话表')
    const dest = rowNamed(page, '把 Redis')
    const box = await boxOf(dest)
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
    await source.dispatchEvent('dragstart', { dataTransfer })
    expect(await dataTransfer.evaluate(data => [...data.types])).toEqual(['application/x-dsh-session'])
    const id = await dataTransfer.evaluate(data => data.getData('application/x-dsh-session'))
    expect(await source.getAttribute('data-key')).toBe('session:' + id)
    await dest.dispatchEvent('dragover', { dataTransfer, clientY: box.y + box.height - 1 })
    const line = page.locator('[data-drop-edge=after]')
    await line.waitFor({ timeout: 3000 })
    expect(await line.evaluate(node => getComputedStyle(node, '::after').height)).toBe('2px')
    await shoot(page, '14-拖动')
    await source.dispatchEvent('dragend', { dataTransfer })
    await expect.poll(() => line.count()).toBe(0)
    expect(await page.evaluate<string>('window.oaTreeGallery.sort()')).toBe('prompt')
    await source.dispatchEvent('dragstart', { dataTransfer })
    await dest.dispatchEvent('drop', { dataTransfer, clientY: box.y + box.height - 1 })
    await expect.poll(() => page.evaluate<string>('window.oaTreeGallery.sort()')).toBe('manual')
    expect((await boxOf(source)).y).toBeGreaterThan((await boxOf(dest)).y)
    await dataTransfer.dispose()
    await page.close()
  })
})

describe('child conversations (28–30e)', () => {
  async function expectChevronGap(row: Locator) {
    const chevron = await boxOf(row.locator('button[aria-expanded]'))
    const icon = await boxOf(row.locator('[data-drag-icon]'))
    expect(icon.x - (chevron.x + chevron.width)).toBe(6)
  }

  const reviewer = '审查员：看 diff'
  const running = '补过期用例'
  const writer = '找会话写入点'
  const ring = (button: Locator) => button.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.outlineColor, style.outlineWidth, style.outlineOffset, style.borderRadius]
  })
  const detachMenu = async (page: Page, title: string) => {
    await rowNamed(page, title).click({ button: 'right', position: { x: title === reviewer ? 220 : 200, y: 24 } })
    const detach = page.getByRole('menuitem', { name: /变成独立对话/ })
    await detach.waitFor({ timeout: 2500 })
    const labels = await page.getByRole('menuitem').allTextContents()
    const reveal = labels.findIndex(label => label.includes('在访达中显示工作目录'))
    expect(reveal).toBeGreaterThan(0)
    expect(labels[reveal - 1]).toContain('拷贝')
    expect(labels[reveal + 1]).toContain('变成独立对话')
    expect(await page.getByRole('menuitem', { name: /置顶|已读|未读|选择|重命名|在父对话里定位/ }).count()).toBe(0)
    return detach
  }

  it.each(['28b-图标', '28b-窄卡', '29-打开'])('keeps the outline only on logical children in %s', async (name) => {
    const page = await openScene(name)
    const icon = rowNamed(page, reviewer).locator('[data-drag-icon]')
    const metrics = () => icon.evaluate((element) => {
      const css = getComputedStyle(element.querySelector('[data-logical]')!)
      const svg = element.querySelector('svg')!.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      return [box.width, box.height, css.borderRadius, css.borderWidth, css.borderColor,
        svg.width, svg.height, svg.x - box.x, svg.y - box.y]
    })
    const expected = [16, 16, '4px', '1px', 'rgb(113, 122, 135)', 12, 12, 2, 2]
    expect(await metrics()).toEqual(expected)
    expect(await rowNamed(page, writer).locator('[data-logical=true]').count()).toBe(0)
    // One that is open on the canvas looks like the others.
    if (name === '29-打开') expect(await page.locator('[data-lit=true]').count()).toBe(0)
    await shoot(page, name)
    await icon.hover()
    expect(await metrics()).toEqual(expected)
    await icon.click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    expect(await metrics()).toEqual(expected)
    await page.close()
  })

  it('shows child counts, activity and both kinds of details', async () => {
    const folded = await openScene('28-折叠')
    expect(await rowNamed(folded, '补会话过期的测试').getByText('5', { exact: true }).count()).toBe(1)
    await shoot(folded, '28-折叠')
    await folded.close()
    const page = await openScene('28-展开')
    await expectChevronGap(rowNamed(page, reviewer))
    await expectChevronGap(rowNamed(page, '补会话过期的测试'))
    for (const name of [writer, reviewer]) {
      const row = rowNamed(page, name)
      expect(await row.evaluate(el => getComputedStyle(el).columnGap)).toBe('6px')
      const icon = await boxOf(row.locator('[data-drag-icon]'))
      const text = await boxOf(row.locator('[data-drag-title]'))
      expect(text.x - icon.x - icon.width).toBe(10)
    }
    expect(await rowNamed(page, '汇总这周的提交').locator('[data-logical=true]').count()).toBe(0)
    await shoot(page, '28-展开')
    for (const [title, kind, age] of [[writer, 'CLI 自己开的', '9 分钟前'], [reviewer, '这个对话另开的', '3 分钟前']] as const) {
      await rowNamed(page, title).hover()
      const detail = page.getByRole('tooltip').filter({ hasText: kind })
      await detail.waitFor({ timeout: 2500 })
      expect((await boxOf(detail)).width).toBe(300)
      expect(await detail.textContent()).toContain(age)
      await shoot(page, '28-' + kind)
    }
    await page.close()
  })

  it('lines up the child expansion action with the child titles', async () => {
    const page = await openScene('28-更多')
    const more = page.getByText('显示更多（还有 3 个）')
    expect((await boxOf(more)).x).toBe((await boxOf(page.getByText(writer, { exact: true }))).x)
    await shoot(page, '28-更多')
    await more.click()
    await rowNamed(page, '补充测试三').waitFor()
    await page.getByText('收起', { exact: true }).click()
    await expect.poll(() => rowNamed(page, '补充测试三').count()).toBe(0)
    await page.close()
  })

  it('omits unsupported actions', async () => {
    const page = await openScene('28-无脱离')
    await rowNamed(page, writer).click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    expect(await page.getByRole('menuitem', { name: /变成独立|重命名|选择|置顶|已读/ }).count()).toBe(0)
    await page.close()
  })

  it.each(['30-菜单', '30-运行菜单'])('uses provider commands in %s', async (name) => {
    const page = await openScene(name)
    const active = name === '30-运行菜单'
    const item = await detachMenu(page, active ? running : reviewer)
    if (!active) await item.hover()
    expect(await page.getByRole('menuitem', { name: /停止并归档/ }).count()).toBe(active ? 1 : 0)
    await shoot(page, name)
    await page.close()
  })

  it.each(['30b-确认', '30b-停止', '30b-重试', '30c-成功'])('confirms, cancels and detaches from the keyboard in %s', async (name) => {
    const page = await openScene(name)
    const stop = name === '30b-停止' || name === '30b-重试'
    const title = stop ? running : reviewer
    const row = rowNamed(page, title)
    if (name === '30c-成功') await expectChevronGap(row)
    const before = await row.getAttribute('data-key')
    await (await detachMenu(page, title)).click()
    const confirm = page.getByRole('button', { name: stop ? '停止并变成独立对话' : '变成独立对话', exact: true })
    await expect.poll(() => confirm.evaluate(button => document.activeElement === button)).toBe(true)
    const prompt = page.getByRole('group').filter({ has: confirm })
    const primaryRing = await ring(confirm)
    expect(primaryRing.slice(1)).toEqual(['2px', '1px', '5px'])
    expect(await prompt.textContent()).toContain(stop ? '会停掉：这一轮回复' : '它下面的 1 个子 agent 跟着走')
    if (name === '30b-确认' || name === '30b-停止') {
      await shoot(page, name)
      const body = page.locator('[data-gallery-scene] div[tabindex="0"]').first()
      const footer = await boxOf(prompt)
      const list = await boxOf(body)
      expect(list.y + list.height).toBeLessThanOrEqual(footer.y)
      await body.evaluate((el) => { el.scrollTop = el.scrollHeight })
      const section = await boxOf(page.getByText('对话', { exact: true }))
      expect(section.y).toBeGreaterThanOrEqual(list.y)
      expect(section.y + section.height).toBeLessThanOrEqual(list.y + list.height)
      if (name === '30b-确认') await shoot(page, '30b-滚到底')
      await page.keyboard.press('Escape')
      await expect.poll(() => confirm.count()).toBe(0)
      expect(await row.evaluate(el => getComputedStyle(el).getPropertyValue('--level').trim())).toBe('1')
    } else {
      await page.keyboard.press('Enter')
      if (name === '30b-重试') {
        await page.getByText(/没能把.*后台没回应/).waitFor({ timeout: 2500 })
        expect(await confirm.count()).toBe(0)
        const retry = page.getByRole('button', { name: '重试', exact: true })
        await expect.poll(() => ring(retry)).toEqual(primaryRing)
        await shoot(page, name)
        await page.keyboard.press('Tab')
        expect(await ring(page.getByRole('button', { name: '知道了', exact: true }))).toEqual(primaryRing)
        await retry.press('Space')
      }
      await page.getByText(/已变成独立对话/).waitFor({ timeout: 2500 })
      expect(await page.getByRole('button', { name: '撤销' }).count()).toBe(0)
      expect(await row.getAttribute('data-key')).toBe(before)
      expect(await row.evaluate(el => getComputedStyle(el).getPropertyValue('--level').trim())).toBe('0')
      expect(await row.locator('[data-logical=true]').count()).toBe(0)
      expect(await row.evaluate(el => getComputedStyle(el).columnGap)).toBe('10px')
      if (!stop) {
        await expectChevronGap(row)
        expect(await page.getByText('在「acme-api」下；它下面的 1 个子 agent 跟着它', { exact: true }).count()).toBe(1)
        expect(await row.getAttribute('data-flash')).toBe('true')
        await row.evaluate((el) => {
          for (const animation of el.getAnimations()) {
            animation.pause()
            animation.currentTime = 0
          }
        })
        await page.screenshot({ path: join(SHOTS, 'gallery-30c-闪动.png') })
        await row.hover()
        await page.getByText('脱离自').waitFor({ timeout: 2500 })
        const id = page.getByRole('tooltip').getByText(/（没变）/)
        expect(await id.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
        await shoot(page, name)
        await page.getByText(/已变成独立对话/).waitFor({ state: 'hidden', timeout: 7000 })
      }
    }
    await page.close()
  })

  it('archives just the child and keeps the parent and siblings', async () => {
    const page = await openScene('30d-归档')
    const row = rowNamed(page, writer)
    await row.hover()
    const archive = row.getByRole('button', { name: '归档' })
    await archive.hover()
    await shoot(page, '30d-归档')
    await archive.click()
    await page.getByRole('button', { name: '撤销' }).waitFor()
    expect(await row.count()).toBe(0)
    expect(await rowNamed(page, reviewer).count()).toBe(1)
    await shoot(page, '30d-撤销')
    await page.close()
  })

  it('can detach a child under an archived parent without restoring it', async () => {
    const page = await openScene('30e-父已归档菜单')
    await page.getByRole('button', { name: '已归档', exact: true }).click()
    expect(await rowNamed(page, writer).getByText('单独归档').count()).toBe(1)
    expect(await rowNamed(page, '复查并发锁').getByText('父已归档').count()).toBe(1)
    await expectChevronGap(rowNamed(page, reviewer))
    await expectChevronGap(rowNamed(page, '补会话过期的测试'))
    const item = await detachMenu(page, reviewer)
    expect(await page.getByRole('menuitem', { name: /恢复/ }).count()).toBe(0)
    await item.hover()
    await shoot(page, '30e-父已归档菜单')
    await item.click()
    await page.getByRole('button', { name: '变成独立对话', exact: true }).press('Space')
    await page.getByText(/已变成独立对话/).waitFor({ timeout: 2500 })
    await page.close()
  })
})
