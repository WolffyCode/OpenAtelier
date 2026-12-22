/** The default markup of the resident composer bar: the 'conversation.composer.bar.view' slot entry. */

import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import {
  IconCopyOutlineRegular, IconPlusOutlineMedium, IconTriangleRightFillRegular, IconWarningOutlineRegular, Toast, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerBarViewProps, ComposerPrimaryAction } from '../contract/slots.ts'
import { DraftEditor } from '../input/editor/DraftEditor.tsx'
import { ContextMeter } from './ContextMeter.tsx'
import { observeControlRow } from './control-row-layout.ts'
import css from './InputBar.module.css'

function StopGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
    </svg>
  )
}

function PrimaryGlyph({ kind }: { readonly kind: ComposerPrimaryAction['kind'] }): ReactNode {
  if (kind === 'stop') return <StopGlyph />
  if (kind === 'sending') {
    return (
      <svg className={css.sendingSpinner} viewBox="0 0 16 16" width="16" height="16" aria-hidden>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" />
        <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === 'continue') return <IconTriangleRightFillRegular size={16} className={css.continueIcon} />
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z" fill="currentColor" />
    </svg>
  )
}

/**
 * Draw the composer card, its tool row and the dock below it from the bar's values.
 * @param props - the bar's values, handlers and element references.
 * @returns the composer's markup.
 */
export function InputBarView({
  variant, sessionId, hasInput, t, renderChild, useProjection, Portal, cardRef, fileInputRef, draft,
  notice, dismissNotice, accessory, typingElsewhere, workspaceTrigger, onRequestWorkspace, onCardMouseDown, keepFocus, attachments,
  locked, modelSeatLocked, commandMenu, filePicker, activity, onActivityChange, stopKeys, stop, showsInterrupt, primary,
}: ComposerBarViewProps): ReactNode {
  // The model text collapses by measuring this row's children, so the measuring belongs to the markup that has them.
  const rowRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const row = rowRef.current
    if (row === null) return
    return observeControlRow(row)
  }, [])
  const hasSessionInput = hasInput && sessionId !== undefined
  const hasToBeSeen = notice?.until === 'seen'
  const activityClass = activity ? css.activityExpanded : css.activity

  return (
    <div className={clsx(css.root, variant === 'hero' && css.hero)}>
      {notice?.level === 'error' && !hasToBeSeen && (
        <Toast
          key={notice.seq}
          text={notice.text}
          icon={<IconWarningOutlineRegular />}
          anchor={cardRef.current}
          onDone={dismissNotice}
        />
      )}
      {notice !== null && (notice.level === 'info' || hasToBeSeen) && (
        <div className={css.notice} role={notice.level === 'error' ? 'alert' : 'status'}>
          {notice.text}
          {hasToBeSeen && <button type="button" className={css.closeNotice} onClick={dismissNotice}>{t('close')}</button>}
        </div>
      )}
      {/* Trigger clicks land on the card, not the editor: the toolbar row's
          disabled controls swallow clicks otherwise (the CSS state disarms
          their pointer events), so the WHOLE capsule is the pick target.
          pointerdown stops here so the Menu's outside-close cannot race the
          click's reopen (close-then-open flickers the chip's open echo). */}
      <div
        ref={cardRef}
        tabIndex={-1}
        className={clsx(css.card, workspaceTrigger && css.cardWorkspaceTrigger)}
        data-composer-card
        data-typing-elsewhere={typingElsewhere ? '' : undefined}
        onClick={workspaceTrigger ? onRequestWorkspace : undefined}
        onPointerDown={workspaceTrigger ? (e) => { e.stopPropagation() } : undefined}
        onMouseDown={onCardMouseDown}
      >
        {sessionId !== undefined && (
          <div className={css.overlayAnchor} data-composer-overlay>{renderChild('conversation.input.overlay', {})}</div>
        )}
        {accessory !== undefined && <div className={css.accessory}>{accessory}</div>}
        {renderChild('conversation.input.attachments', attachments)}
        {/* One scrollport, one text surface: the contenteditable grows with
            its content and .scroll — capped at 14 lines in CSS — is the only
            thing that scrolls. Chips are decorator portals inside the same
            surface, so wrapping, caret geometry, and scrolling are the
            browser's own. */}
        <DraftEditor classNames={css} {...draft} />
        <div ref={rowRef} className={css.row}>
          {/* Another composer of this Session holds the keyboard: its text shows here as it is typed, with no caret,
              and this line says where it comes from (OpenAtelier K12, S12 6.2). Clicking in here types here. */}
          {typingElsewhere && <div className={css.typingElsewhere} data-composer-typing-elsewhere role="status">
            <IconCopyOutlineRegular size={12} />
            {t('input.typingElsewhere')}
          </div>}
          <div className={css.tools} hidden={activity || typingElsewhere}>
            <Tooltip label={t('input.commands')} side="top" portal>
              <button
                type="button"
                className={css.add}
                aria-label={t('input.commands')}
                aria-haspopup="listbox"
                aria-expanded={commandMenu.open}
                disabled={locked || !commandMenu.available}
                onMouseDown={keepFocus}
                onClick={commandMenu.toggle}
              >
                <IconPlusOutlineMedium size={14} />
              </button>
            </Tooltip>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={filePicker.accept}
              disabled={!filePicker.enabled}
              hidden
              onChange={filePicker.onChange}
            />
            <div className={css.modes}>
              {sessionId === undefined ? null : renderChild('conversation.input.permission', { locked })}
              {sessionId === undefined ? null : renderChild('conversation.input.plan', { locked })}
            </div>
            {hasSessionInput ? renderChild('conversation.input.left', {}) : null}
          </div>
          <div className={clsx(css.trailing, activity && css.trailingActive)}>
            <div className={css.standardControls} hidden={activity}>
              {hasSessionInput ? renderChild('conversation.input.right', {}) : null}
              {sessionId === undefined ? null : renderChild('conversation.input.model', { locked: modelSeatLocked })}
            </div>
            {hasSessionInput ? <div className={activityClass}>
              {renderChild('conversation.input.activity', { locked, onActiveChange: onActivityChange })}
            </div> : null}
            {showsInterrupt && (
              <Tooltip label={t('input.stop')} shortcutKeys={stopKeys} side="top" disabled={stop === undefined} portal>
                <button
                  type="button"
                  className={css.primary}
                  aria-label={t('input.stop')}
                  disabled={stop === undefined}
                  onMouseDown={keepFocus}
                  onClick={stop}
                >
                  <StopGlyph />
                </button>
              </Tooltip>
            )}
            {primary !== undefined && (
              <Tooltip
                label={primary.label}
                shortcutKeys={primary.kind === 'stop' ? stopKeys : undefined}
                side="top"
                disabled={primary.disabled}
                portal
              >
                <button
                  type="button"
                  className={css.primary}
                  aria-label={primary.label}
                  aria-busy={primary.kind === 'sending'}
                  data-sending={primary.kind === 'sending' ? '' : undefined}
                  disabled={primary.disabled}
                  onMouseDown={keepFocus}
                  onClick={primary.onPress}
                >
                  <PrimaryGlyph kind={primary.kind} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>
      </div>
      <div className={css.dock} data-composer-dock>
        {variant === 'composer' && hasSessionInput
          ? renderChild('conversation.composer.dock', {})
          : null}
        {activity ? null : <ContextMeter useProjection={useProjection} t={t} Portal={Portal} />}
      </div>
    </div>
  )
}
