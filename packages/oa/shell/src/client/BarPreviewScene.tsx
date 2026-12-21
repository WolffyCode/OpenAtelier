/** Inert sample cards for the bar editor. There is no second set of live components. @module */
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { CARD_HEAD_CLASS, CARD_TAB_CLASS, SHOWN_CARD_TAB_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { paletteVar, type PaletteName } from '@openatelier/ui-brand/client/palette'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShellLocaleKey } from './locales.ts'
import css from './BarPreviewScene.module.css'

type Copy = Translate<ShellLocaleKey>
const SESSION = 'session.ts'
const TEST_FILE = 'session.test.ts'
const MIDDLEWARE = 'middleware.ts'
const PATH = ['acme-api', 'src', 'auth', SESSION]
const GRID: readonly [IconName, PaletteName, ShellLocaleKey][] = [
  ['g-chat', 'sky', 'preview.conversation'], ['g-folder', 'apricot-light', 'preview.files'], ['g-code', 'lime', 'preview.editor'],
  ['g-note', 'paper', 'preview.doc'], ['g-diff', 'lime-light', 'preview.diff'], ['g-term', 'graphite', 'preview.terminal'],
  ['g-globe', 'orchid', 'preview.browser'], ['g-git', 'lime-deep', 'preview.git'], ['g-list', 'sky-light', 'preview.tree'],
]
const CODE = [
  'import { redis } from "../redis"',
  'import type { Session } from "./types"',
  '',
  'const TTL = 15 * 60',
  'export async function readSession(id: string) {',
  '  const key = sessionKey(id)',
  '  const data = await redis.get(key)',
  '  if (!data) return null',
  '  await redis.expire(key, TTL)',
  '  return JSON.parse(data) as Session',
  '}',
]

function Heading({ title, t, editor, linked }: { title: string; t: Copy; editor?: boolean; linked?: boolean }) {
  return <div className={`${css.head} ${CARD_HEAD_CLASS}`}>
    <span className={`${css.tab} ${CARD_TAB_CLASS} ${SHOWN_CARD_TAB_CLASS}`}>
      <span style={{ color: paletteVar(editor ? 'lime' : 'sky') }}><Icon name={editor ? 'g-code' : 'g-chat'} size={16} /></span>
      <span className={css.name}>{title}</span>
      {linked && <span className={css.sync}><Icon name="sync-cards" size={11} />2</span>}
      <Icon name="general/close" size={14} />
    </span>
    {editor && <>
      <span className={`${css.other} ${CARD_TAB_CLASS}`} data-preview-file="">
        <span style={{ color: paletteVar('lime') }}><Icon name="g-code" size={16} /></span>
        <span className={css.name}>{MIDDLEWARE}</span>
        <Icon name="general/close" size={14} />
      </span>
      <span className={`${css.other} ${CARD_TAB_CLASS}`} data-preview-terminal="">
        <span style={{ color: paletteVar('graphite') }}><Icon name="g-term" size={16} /></span>
        <span className={css.name}>{t('preview.terminal')}</span>
        <i className={css.running} />
      </span>
    </>}
    <span className={css.add}><Icon name="general/add" size={16} /></span>
    <span className={css.actions}>
      {editor && <><Icon name="general/pin" /><Icon name="link-chain" /><Icon name="max-arrows" /></>}
      <Icon name="general/close" />
    </span>
  </div>
}

function Chat({ t }: { t: Copy }) {
  const steps: [IconName, string, string, string][] = [
    ['general/show', t('preview.read'), SESSION, MIDDLEWARE],
    ['general/search', t('preview.search'), 'refreshToken', '3'],
    ['general/edit', t('preview.edit'), SESSION, '+9 −3'],
    ['toolwindows/terminal', t('preview.run'), 'pnpm test auth', t('preview.result')],
  ]
  return <div className={css.chat}>
    <Heading title={t('preview.chat')} linked t={t} />
    <div className={css.content}>
      <p>{t('preview.intro')}</p>
      <div className={css.bubble}>{t('preview.prompt')}</div>
      <div className={css.meta}>10:42<Icon name="general/copy" size={14} /></div>
      <div className={css.summary}>{t('preview.done')}<Icon name="general/chevronDown" size={12} /></div>
      {steps.map(([icon, action, file, status]) => <div key={icon} className={css.step}>
        <Icon name={icon} size={15} />{action}<b>{file}</b><span>{status}</span>
      </div>)}
      <p>{t('preview.reply')}</p>
      <div className={css.patch}><Icon name="fileTypes/typeScript" />{SESSION}<span>+9</span><b>−3</b></div>
      <div className={css.summary}><Icon name="general/copy" /><Icon name="general/moreHorizontal" /></div>
    </div>
    <div className={css.compose}>
      {t('preview.message')}
      <div className={css.controls}><Icon name="general/add" /><Icon name="general/locked" />{t('preview.access')}
        <Icon name="general/chevronDown" /><span>{t('preview.model')}</span><Icon name="general/chevronDown" />
        <Icon name="arrow-up" />
      </div>
    </div>
    <div className={css.foot}>{t('preview.stats')}</div>
  </div>
}

function Editor({ t }: { t: Copy }) {
  return <div className={css.editor} data-focused="">
    <Heading title={SESSION} editor t={t} />
    <div className={css.path}>
      {PATH.map((name, i) => <span key={name}>
        {i > 0 && <Icon name="general/chevronRight" size={12} />}
        {name === SESSION && <Icon name="fileTypes/typeScript" size={14} />}{name}
      </span>)}
    </div>
    <pre>{CODE.map((line, i) => <span className={css.source} key={line}>
      <span>{i + 1}</span>{line}
    </span>)}</pre>
  </div>
}

/**
 * @param props - the left bar's presence and localized example.
 * @returns the static sample at the same scale as the preview's placement zones.
 */
export function BarPreviewScene({ inset, t }: { readonly inset: boolean; readonly t: Copy }) {
  return <div className={css.scene} aria-hidden="true" data-inset={inset || undefined}>
    <div className={css.lights}><i /><i /><i /></div>
    <span className={css.canvas}>
      <span><Icon name="canvas-default" size={14} /></span>
      {t('preview.workspace')}<Icon name="general/chevronDown" size={14} />
    </span>
    <div className={css.sample}>
      <Chat t={t} />
      <Editor t={t} />
      <div className={css.test}>
        <Heading title={t('preview.test')} t={t} />
        <div className={css.bubble}>{t('preview.testPrompt')}</div>
        <div className={css.step}><Icon name="general/edit" size={15} />{t('preview.edit')}<b>{TEST_FILE}</b><span>+24</span></div>
        <div className={css.compose}>{t('preview.message')}<div className={css.controls}>1:12<span /><i /></div></div>
      </div>
      <div>
        <Heading title={t('preview.tab')} t={t} />
        <div className={css.tiles}>
          {GRID.map(([glyph, hue, label]) => <div key={glyph}>
            <span style={{ color: paletteVar(hue) }}><Icon name={glyph} size={19} /></span>
            {t(label)}
          </div>)}
        </div>
      </div>
    </div>
  </div>
}
