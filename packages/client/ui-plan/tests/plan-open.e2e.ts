/** The browser must send button clicks to the plan that owns the review, independently of automatic previews. */
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'

it('opens a review on mount and on a real click, even after another session becomes current', async () => {
  const assets = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client'
        import { apply } from '../src/client/index.ts'
        const requests = []
        const registrations = new Map()
        const registry = { register() { return () => {} } }
        apply({
          effect: install => install(),
          locale: { ...registry, bind: () => key => key },
          remote: { session: {} }, resources: registry, uiConversation: { events: registry },
          sidebarRightTabs: registry, sessions: { subagentAddress: () => undefined },
          sidebarRight: {
            mounted: { getSnapshot: () => 'first' },
            openResource: (url, options) => {
              requests.push([options.origin, options.trigger, url])
              document.querySelector('output').textContent = JSON.stringify(requests)
            },
          },
          slots: {
            inject: (_slot, install) => install(),
            register: (row, component) => registrations.set(row.name, { row, component }),
          },
        })
        const { row, component: Review } = registrations.get('conversation.plan-review.actions')
        const injected = row.inject('first')
        const store = row.store.create()
        createRoot(document.querySelector('main')).render(
          <Review review={{ callId: 'plan', plan: '# Plan' }} requestKey='q'
            t={key => key} openReview={injected.openReview} actions={store.actions}
            useStore={select => select(store.getSnapshot())}
            useSidebarMounted={select => select(injected.hooks.sidebarMounted.getSnapshot())} />
        )
        document.querySelector('#switch').onclick = () => {
          injected.hooks.sidebarMounted.getSnapshot = () => 'second'
        }
      `,
    },
    bundle: true,
    loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    write: false,
    jsx: 'automatic',
    outfile: 'plan.js',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ offline: true, colorScheme: 'dark' })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<main></main><button id="switch">Other session</button><output></output>')
  for (const file of assets.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    else await page.addScriptTag({ content: file.text })
  }
  const address = 'dsh-resource://plan/first/plan'
  const auto = ['first', 'auto', address]
  expect(errors).toEqual([])
  await page.getByText(JSON.stringify([auto]), { exact: true }).waitFor()
  await page.locator('#switch').click()
  await page.locator('main button').click()
  expect(await page.locator('output').textContent()).toBe(JSON.stringify([auto, ['first', 'user', address]]))
  expect(errors).toEqual([])
})
