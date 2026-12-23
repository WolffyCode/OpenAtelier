/**
 * A turn that edits, creates, and shell-appends files in a git workspace ends with the changed-files card; its rows show
 * what changed below them.
 */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import { deriveReplayScript, parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import {
  assertFinalWorkspaceSnapshot, captureExpandedTurnProcessAria, compareOrRefreshGolden,
  fixtureUserPrompts, launchWebScaffold, recordFixture, watchConsole,
  webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { openSettings, connectFreshWorkspaceZh, expandOwningTurnProcess, ZH_BROWSER_LOCALE } from './support.ts'

const DIR = fileURLToPath(new URL('../../../snapshots/web/changed-files-turn', import.meta.url))
const FIXTURE = join(DIR, 'session.v3.jsonl')
const MODE = webSnapshotMode()
const PROMPT = '不用先查看目录，直接做四件事：把 intro.md 里的标题「示例项目」改成「项目说明」，新建 src/util.ts 导出一个两数相加的 add 函数，新建 app.local 写一行 mode=demo，最后用 bash 在 notes.txt 末尾追加一行 done。'

/** Seed a committed repository so the turn's own edits are the only difference between its snapshots; `*.local` stays ignored. */
async function seedRepository(cwd: string): Promise<void> {
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, 'intro.md'), '# 示例项目\n\n一个用于演示的仓库。\n')
  await writeFile(join(cwd, 'notes.txt'), 'start\n')
  await writeFile(join(cwd, '.gitignore'), '*.local\n')
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=seed@example.com', '-c', 'user.name=seed', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
}

/** Sample the real opacity transition at its midpoint without depending on wall-clock scheduling. */
function hoverOpacityTransition(page: Page, closing: boolean): Promise<{ duration: number; opacity: number }> {
  return page.evaluate(closing => new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const card = document.querySelector('[data-changes-hover-preview]')?.parentElement
      if (card === undefined || card === null || card.hasAttribute('data-closing') !== closing) return
      const initialOpacity = Number(getComputedStyle(card).opacity)
      const animation = card.getAnimations().find(animation => animation instanceof CSSTransition && animation.transitionProperty === 'opacity')
      observer.disconnect()
      if (animation === undefined) { resolve({ duration: 0, opacity: initialOpacity }); return }
      animation.pause()
      animation.currentTime = 50
      const opacity = Number(getComputedStyle(card).opacity)
      const duration = Number(animation.effect!.getTiming().duration)
      animation.finish()
      resolve({ duration, opacity })
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-closing'] })
    if (closing) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  }), closing)
}

describe('web e2e: a git workspace turn ends with its changed files', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let cwd: string
  let replayRoot: string | undefined
  let releasePreparations: (() => void) | undefined

  beforeAll(async () => {
    let replayOverride: string | undefined
    if (MODE !== 'record') {
      replayRoot = await mkdtemp(join(tmpdir(), 'dsh-changed-files-turn-replay-'))
      replayOverride = join(replayRoot, 'replay.override.json')
      const script = deriveReplayScript(parseSessionLog(await readFile(FIXTURE, 'utf8')))
      // Recorded absolute paths must follow each isolated Session's working directory.
      const cwdToken = '{{fromRequest:Current working directory: "([^"]+)"}}'
      await writeFile(replayOverride, JSON.stringify(script).replaceAll('{{cwd}}', JSON.stringify(cwdToken).slice(1, -1)))
    }
    scaffold = await launchWebScaffold({
      developerTools: false,
      compareReplaySession: MODE === 'refresh' ? true : 'read-only',
      extraOverlayPath: fileURLToPath(new URL('./changed-files-turn.overlay.yml', import.meta.url)),
      ...(replayOverride === undefined ? {} : { replayFixture: FIXTURE, replayOverride }),
    })
    await seedRepository(join(scaffold.workspaceCwd, 'workspace'))
    browser = await chromium.launch()
    const context = await browser.newContext({
      viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai',
    })
    page = await context.newPage()
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]')
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  })

  afterAll(async () => {
    releasePreparations?.()
    try {
      await browser?.close()
    } finally {
      try {
        await scaffold?.close()
      } finally {
        if (replayRoot !== undefined) await rm(replayRoot, { recursive: true, force: true })
      }
    }
  })

  it('records the edited, created, and shell-appended files with their line counts', async () => {
    if (MODE !== 'record') expect(fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))).toEqual([PROMPT])
    const settled = scaffold.whenTurnSettled()
    const preparations = ['edit', 'write'].map(name => ({
      name, callId: '', args: new PartialArguments(), ready: Promise.withResolvers<{ callId: string }>(),
      release: Promise.withResolvers<undefined>(), held: false,
      contentField: name === 'write' ? 'content' : 'old_string',
      contentReady: Promise.withResolvers<undefined>(), contentRelease: Promise.withResolvers<undefined>(),
      contentHeld: false,
    }))
    const names = new Map<string, string>()
    const dispose = scaffold.ctx.on('llm/stream', async function* (_options, next) {
      for await (const chunk of next()) {
        yield chunk
        if (chunk.type !== 'tool-call-delta') continue
        if (chunk.name !== undefined) names.set(chunk.id, chunk.name)
        const preparation = preparations.find(value => value.name === names.get(chunk.id))
        if (preparation === undefined || preparation.contentHeld || chunk.argumentsDelta.length === 0) continue
        if (preparation.callId === '') preparation.callId = chunk.id
        if (preparation.callId !== chunk.id) continue
        preparation.args.append(chunk.argumentsDelta)
        if (!preparation.held) {
          if (!preparation.args.complete('file_path')) continue
          preparation.held = true
          preparation.ready.resolve({ callId: chunk.id })
          await preparation.release.promise
        }
        if (!preparation.args.has(preparation.contentField) || preparation.args.complete(preparation.contentField)) continue
        const length = preparation.args.stringLength(preparation.contentField)
        if (length === undefined || length === 0) continue
        preparation.contentHeld = true
        preparation.contentReady.resolve(undefined)
        await preparation.contentRelease.promise
      }
    }, { prepend: true })
    releasePreparations = () => {
      for (const preparation of preparations) {
        preparation.release.resolve(undefined)
        preparation.contentRelease.resolve(undefined)
      }
      dispose()
    }
    const input = page.locator('[data-composer-input]').first()
    await input.fill(PROMPT)
    await input.press('Enter')
    const observations = preparations.map(async (preparation) => {
      const { callId } = await Promise.race([
        preparation.ready.promise,
        settled.then(() => { throw new Error(`No ${preparation.name} argument prefix was streamed`) }),
      ])
      const row = page.locator(`[data-chat-call-id="${callId}"] [data-state="preparing"]`)
      await row.waitFor({ state: 'attached' })
      await expandOwningTurnProcess(page, row)
      const argumentPath = preparation.args.text('file_path')
      if (argumentPath === undefined) throw new Error('held preparation has no string file_path')
      await row.getByText(argumentPath, { exact: true }).waitFor()
      expect(await row.getByRole('button').count()).toBe(0)
      expect(await row.locator('[aria-expanded]').count()).toBe(0)
      expect(await row.locator('pre').count()).toBe(0)
      expect(await row.getByText(/^\d+KB$/).count()).toBe(0)
      await compareOrRefreshGolden(join(DIR, `preparing-${preparation.name}.expected.md`), await row.ariaSnapshot(), MODE)
      preparation.release.resolve(undefined)
      await Promise.race([
        preparation.contentReady.promise,
        settled.then(() => { throw new Error(`No open ${preparation.name} content prefix was streamed`) }),
      ])
      await row.getByText('1KB', { exact: true }).waitFor()
      expect(await row.locator('[aria-expanded]').count()).toBe(0)
      expect(await row.locator('pre').count()).toBe(0)
      await compareOrRefreshGolden(join(DIR, `preparing-${preparation.name}-content.expected.md`), await row.ariaSnapshot(), MODE)
      preparation.contentRelease.resolve(undefined)
    })
    const [sessionId] = await Promise.all([settled, ...observations]).finally(() => { releasePreparations?.() })
    const session = scaffold.ctx.agents.get(sessionId)?.session
    if (session?.header.cwd === undefined) throw new Error('changed-files Session has no workspace')
    cwd = session.header.cwd
    if (MODE === 'record') await recordFixture(scaffold, sessionId, FIXTURE)

    const announced = session.snapshotEvents().filter(event => event.type === 'workspace/changes').at(-1)
    expect(announced, 'the turn must announce its changed files').toBeDefined()
    if (announced === undefined) throw new Error('no changed-files announcement')
    expect(announced.data).toEqual({ turn: 1 })
    // The log carries only the turn; the Host serves the summary for the announcing event while the Session lives.
    const summary = scaffold.ctx.workspaceChanges.summary(sessionId, announced.seq)
    if (summary === undefined) throw new Error('the Host serves no summary for the announcement')
    // app.local is ignored by the repository, so its counts come from the write call rather than git.
    expect(summary.files.map(file => file.display)).toEqual(['app.local', 'intro.md', 'notes.txt', 'src/util.ts'])
    expect(summary.total).toBe(4)
    for (const file of summary.files) expect(file.added).toBeGreaterThan(0)
    expect(summary.files[0]).toMatchObject({ path: 'app.local', added: 1, deleted: 0 })
    expect(summary.files[2]).toMatchObject({ path: 'notes.txt', added: 1, deleted: 0 })
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('start\ndone\n')

    const card = page.locator('[data-changed-files]')
    expect(await card.count()).toBe(0)
    const header = page.locator('header').filter({ has: page.locator('[data-conversation-header-leading]') })
    expect(await header.getByRole('tablist').count()).toBe(0)
    const compactHeight = await header.evaluate(element => element.getBoundingClientRect().height)
    expect(compactHeight).toBeLessThan(60)
    await openSettings(page, 'zh')
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.getByRole('switch', { name: '显示代码工作视图' }).click()
    await expect.poll(() => settings.getByRole('switch', { name: '显示代码工作视图' }).getAttribute('aria-checked')).toBe('true')
    await settings.getByRole('button', { name: '关闭', exact: true }).click()
    await header.getByRole('tablist').waitFor({ state: 'visible' })
    expect(await header.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(compactHeight)
    await card.waitFor({ state: 'visible' })
    expect(await card.getByText('已编辑 4 个文件', { exact: true }).count()).toBe(1)
    expect(await card.getByRole('listitem').count()).toBe(4)
    expect(await card.getByRole('button', { name: '展开全部 4 个改动文件' }).count()).toBe(0)
    // The header and every row open the turn's review in the Sidebar, with or without a Host desktop.
    expect(await card.getByRole('button', { name: '在侧边栏查看本轮改动' }).count()).toBe(1)
    expect(await card.getByRole('button', { name: '查看 notes.txt 的改动' }).count()).toBe(1)
    const geometry = await card.evaluate((element) => {
      const requiredElement = <T extends Element>(value: T | null | undefined, name: string): T => {
        if (value === null || value === undefined) throw new Error(`changed-files layout is missing ${name}`)
        return value
      }
      const header = requiredElement(element.children[0] as HTMLElement | undefined, 'header')
      const tile = requiredElement(header.children[0] as HTMLElement | undefined, 'tile')
      const icon = requiredElement(tile.querySelector('svg'), 'icon')
      const titles = requiredElement(header.children[1] as HTMLElement | undefined, 'titles')
      const title = requiredElement(titles.children[0] as HTMLElement | undefined, 'title')
      const stat = requiredElement(titles.children[1] as HTMLElement | undefined, 'stat')
      const list = requiredElement(element.querySelector('ul'), 'list')
      const row = requiredElement(list.querySelector('button'), 'row')
      const path = requiredElement(row.children[0] as HTMLElement | undefined, 'path')
      return {
        radius: getComputedStyle(element).borderRadius,
        headerHeight: header.getBoundingClientRect().height,
        headerPadding: getComputedStyle(header).padding,
        tileSize: `${tile.getBoundingClientRect().width}x${tile.getBoundingClientRect().height}`,
        tileBorder: getComputedStyle(tile).borderTopWidth,
        iconViewBox: icon.getAttribute('viewBox'),
        iconWidth: icon.getAttribute('width'),
        titleFontSize: getComputedStyle(title).fontSize,
        statFontSize: getComputedStyle(stat).fontSize,
        listPadding: getComputedStyle(list).padding,
        rowHeight: row.getBoundingClientRect().height,
        rowPadding: getComputedStyle(row).padding,
        rowFontSize: getComputedStyle(row).fontSize,
        pathFontSize: getComputedStyle(path).fontSize,
      }
    })
    expect(geometry).toEqual({
      radius: '16px',
      headerHeight: 60,
      headerPadding: '8px 10px',
      tileSize: '40x40',
      tileBorder: '1px',
      iconViewBox: '0 0 28 28',
      iconWidth: '20',
      titleFontSize: '13px',
      statFontSize: '10px',
      listPadding: '0px',
      rowHeight: 32,
      rowPadding: '7px 18px 7px 14px',
      rowFontSize: '11px',
      pathFontSize: '12px',
    })
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })

  it('previews a single column with a scrollable path and no file notes or hunk headers', async () => {
    const card = page.locator('[data-changed-files]')
    const row = card.getByRole('button', { name: '查看 notes.txt 的改动' })
    const preview = page.locator('[data-changes-hover-preview]')
    const entrance = hoverOpacityTransition(page, false)
    await row.hover()
    expect(await entrance).toEqual({ duration: 100, opacity: 0.5 })
    await preview.locator('[data-review-view="unified"]').waitFor({ state: 'visible' })
    expect(await preview.locator('[data-diff-side]').count()).toBe(0)
    expect(await preview.locator('[data-diff-hunk-header]').isVisible()).toBe(false)
    const geometry = await preview.evaluate((element) => {
      const popup = element.parentElement!.getBoundingClientRect()
      const card = document.querySelector('[data-changed-files]')!.getBoundingClientRect()
      return { inset: popup.left - card.left, width: popup.width, cardWidth: card.width, height: popup.height }
    })
    expect(geometry.inset).toBe(24)
    expect(geometry.width).toBe(geometry.cardWidth - 48)
    expect(geometry.height).toBeLessThanOrEqual(420)
    const path = preview.locator('[data-changes-preview-path]')
    expect(await row.evaluate(element => document.getElementById(element.getAttribute('aria-describedby')!)?.textContent)).toBe(await path.textContent())
    expect(await path.getAttribute('tabindex')).toBeNull()
    const pathStyle = await path.evaluate((element) => {
      const style = getComputedStyle(element)
      return { family: style.fontFamily, overflow: style.overflowX, whiteSpace: style.whiteSpace, ellipsis: style.textOverflow }
    })
    expect(pathStyle.family).toMatch(/mono/i)
    expect(pathStyle).toMatchObject({ overflow: 'auto', whiteSpace: 'nowrap', ellipsis: 'clip' })
    await path.evaluate((element) => { element.style.maxWidth = '160px'; element.scrollLeft = 50 })
    expect(await path.evaluate(element => element.scrollLeft)).toBe(50)
    await path.evaluate((element) => { element.style.removeProperty('max-width') })
    await compareOrRefreshGolden(join(DIR, 'hover.expected.md'), await preview.locator('[data-review-view]').ariaSnapshot(), MODE)
    await preview.hover()
    await preview.locator('[data-review-view]').evaluate((element) => {
      const line = element.querySelector('[data-diff-line]')!
      for (let index = 0; index < 40; index++) element.appendChild(line.cloneNode(true))
    })
    await expect.poll(() => preview.evaluate(element => element.parentElement!.getBoundingClientRect().height)).toBe(420)
    const scroll = preview.locator('[data-review-view]')
    await scroll.evaluate((element) => { element.scrollTop = 80 })
    await expect.poll(() => scroll.evaluate(element => element.scrollTop)).toBe(80)
    await row.click()
    await preview.waitFor({ state: 'detached' })
    // The comparison takes its place below the row, until the row is activated again.
    const below = card.locator('[data-changes-below] [data-review-view="unified"]')
    await below.waitFor({ state: 'visible' })
    await row.click()
    await below.waitFor({ state: 'detached' })
    await card.getByRole('button', { name: '查看 src/util.ts 的改动' }).hover()
    await preview.locator('[data-diff-code]').first().waitFor({ state: 'visible' })
    expect(await preview.locator('[data-review-view="unified"]').count()).toBe(1)
    expect(await preview.locator('[data-diff-note]').isVisible()).toBe(false)
    // Empty comparisons keep their status; only metadata accompanying code is hidden.
    await preview.locator('[data-diff-note]').evaluate((element) => { element.setAttribute('data-diff-note', 'empty') })
    expect(await preview.locator('[data-diff-note]').isVisible()).toBe(true)
    await preview.locator('[data-diff-note]').evaluate((element) => { element.setAttribute('data-diff-note', 'metadata') })
    expect(await preview.locator('[data-diff-hunk-header]').isVisible()).toBe(false)
    await expect.poll(() => preview.evaluate(element => Number(getComputedStyle(element.parentElement!).opacity))).toBe(1)
    expect(await hoverOpacityTransition(page, true)).toEqual({ duration: 100, opacity: 0.5 })
    await preview.waitFor({ state: 'detached' })
    for (const key of ['Enter', 'Space']) {
      await page.mouse.move(0, 0)
      await row.focus()
      await row.hover()
      await preview.locator('[data-review-view="unified"]').waitFor({ state: 'visible' })
      await row.press(key)
      await preview.waitFor({ state: 'detached' })
      await below.waitFor({ state: 'visible' })
      await row.press(key)
      await below.waitFor({ state: 'detached' })
    }
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })

  it.skipIf(MODE === 'record')('replays the workspace and the Chinese conversation', async () => {
    await assertFinalWorkspaceSnapshot(DIR, cwd, { ignoredRootEntries: ['.git'] })
    const aria = await captureExpandedTurnProcessAria(page, '[data-chat-flow]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(join(DIR, 'ui.expected.md'), aria, MODE)
  })
})
