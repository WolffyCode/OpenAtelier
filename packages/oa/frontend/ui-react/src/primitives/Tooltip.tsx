/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/Tooltip.tsx. */
import { cloneElement, useCallback, useEffect, useRef, useState } from 'react'
import type { FocusEventHandler, MouseEventHandler, PointerEventHandler, ReactElement, Ref } from 'react'
import { createPortal } from 'react-dom'
import { isPointerLast } from './input-modality.ts'
import { placeTooltip, type TooltipSide } from './tooltip-placement.ts'
import css from './Tooltip.module.css'

const hoverDelay = 500
/** Leaving a bubble keeps the next one from waiting for this long, so that a row of buttons can be read by moving along it. */
const warmTime = 150
/** The bubble the pointer left last, across all tooltips. */
let warmth: { readonly owner: object; readonly at: number } | undefined

function delayNow() {
  const isWarm = warmth !== undefined && performance.now() - warmth.at <= warmTime
  return isWarm ? 0 : hoverDelay
}

interface AnchorProps {
  ref?: Ref<HTMLElement> | undefined
  onPointerEnter?: PointerEventHandler | undefined
  onPointerLeave?: PointerEventHandler | undefined
  onPointerDown?: PointerEventHandler | undefined
  onClick?: MouseEventHandler | undefined
  onFocus?: FocusEventHandler | undefined
  onBlur?: FocusEventHandler | undefined
}

interface TooltipProps {
  label: string
  shortcutKeys?: readonly string[] | undefined
  /** The preferred side. Another one is taken where it does not fit. */
  side?: TooltipSide | undefined
  /** Under the body, where nothing around the anchor can clip or cover it. */
  portal?: boolean
  disabled?: boolean
  children: ReactElement<AnchorProps>
}

/** A bubble that names its anchor once the pointer rests on it, or at once when the keyboard reaches it. */
export function Tooltip({ label, shortcutKeys = [], side = 'bottom', portal = false, disabled = false, children }: TooltipProps) {
  const { props: own } = children
  const anchor = useRef<HTMLElement | null>(null)
  const bubble = useRef<HTMLSpanElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const isHovered = useRef(false)
  const [place, setPlace] = useState<DOMRect | undefined>(undefined)
  const isVisible = place !== undefined && !disabled

  const childRef = own.ref
  const mergedRef = useCallback((node: HTMLElement | null) => {
    anchor.current = node
    if (typeof childRef === 'function') return childRef(node)
    if (childRef) childRef.current = node
  }, [childRef])

  // An anchor that is gone must not warm what comes next.
  useEffect(() => () => { if (warmth?.owner === anchor) warmth = undefined }, [])

  // The size is only known once it is laid out. Until then it is not seen.
  useEffect(() => {
    const node = bubble.current
    if (!place || !isVisible || !node) return
    let size: ResizeObserverSize | undefined
    function fit() {
      if (!size || !anchor.current) return
      const placed = placeTooltip({
        anchor: anchor.current.getBoundingClientRect(), width: size.inlineSize, height: size.blockSize,
        viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, side,
      })
      node!.style.left = placed.left + 'px'
      node!.style.top = placed.top + 'px'
      node!.style.visibility = 'visible'
    }
    const observer = new ResizeObserver((entries) => {
      size = entries.at(-1)!.borderBoxSize[0]
      fit()
    })
    observer.observe(node, { box: 'border-box' })
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [place, isVisible, side])

  const cancel = useCallback(() => clearTimeout(timer.current), [])
  const hide = useCallback(() => {
    cancel()
    setPlace(undefined)
  }, [cancel])
  // No leave event comes when a click on the anchor disables it.
  useEffect(() => {
    if (disabled) {
      isHovered.current = false
      hide()
    }
    return cancel
  }, [disabled, hide, cancel])

  function show() {
    const node = anchor.current
    if (!disabled && node) setPlace(node.getBoundingClientRect())
  }

  const hasKeys = shortcutKeys.length > 0
  const content = isVisible && <span ref={bubble} className={css.bubble} role="tooltip"
    aria-label={hasKeys ? [label, ...shortcutKeys].join(' ') : undefined} data-portal={portal || undefined}
    style={{ left: place.left, top: place.top, visibility: 'hidden' }}>
    <span className={css.label}>{label}</span>
    {hasKeys && <span className={css.keys}>{shortcutKeys.map((key, index) => <kbd key={index}>{key}</kbd>)}</span>}
  </span>

  return <>
    {cloneElement(children, {
      ref: mergedRef,
      onPointerEnter(event) {
        own.onPointerEnter?.(event)
        // With a button down something is being dragged over it.
        if (event.pointerType === 'touch' || event.buttons) return
        isHovered.current = true
        cancel()
        const delay = delayNow()
        if (delay) timer.current = setTimeout(show, delay)
        else show()
      },
      onPointerLeave(event) {
        own.onPointerLeave?.(event)
        isHovered.current = false
        if (isVisible) warmth = { owner: anchor, at: performance.now() }
        hide()
      },
      onPointerDown(event) {
        own.onPointerDown?.(event)
        hide()
      },
      // What the anchor does often changes with it, and the bubble would name the wrong thing.
      onClick(event) {
        own.onClick?.(event)
        hide()
      },
      onFocus(event) {
        own.onFocus?.(event)
        // A menu that closes gives the focus back, which nobody asked to read.
        if (isPointerLast()) return
        cancel()
        show()
      },
      onBlur(event) {
        own.onBlur?.(event)
        if (!isHovered.current) hide()
      },
    })}
    {portal ? content && createPortal(content, document.body) : content}
  </>
}
