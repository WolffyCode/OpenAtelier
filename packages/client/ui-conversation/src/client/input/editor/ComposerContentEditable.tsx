/**
 * The composer's contenteditable host: binds one shell-owned Lexical editor
 * to a resident div. Session-maybe by design — a null editor renders the
 * same DOM inert (the no-session Workspace-trigger state), so switching
 * between the two never swaps the element tree. Editability has ONE writer:
 * this component reflects the `editable` prop onto the editor; nothing else
 * calls setEditable.
 */
import { useLayoutEffect, useRef } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { SKIP_DOM_SELECTION_TAG, type LexicalEditor } from 'lexical'

/** Host props: the editor binding plus the div passthroughs the bar owns. */
export interface ComposerContentEditableProps extends HTMLAttributes<HTMLDivElement> {
  /** The shell-owned editor; null renders the same div unbound and inert. */
  readonly editor: LexicalEditor | null
  /** Whether the user may edit (readOnly/disabled states fold in here). */
  readonly editable: boolean
}

/**
 * Render the composer's editable surface.
 * @param props - editor binding, editability, and div passthroughs.
 * @returns the resident contenteditable div.
 */
export function ComposerContentEditable({ editor, editable, ...rest }: ComposerContentEditableProps): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (editor === null || el === null) return
    // Binding a root reconciles the retained draft selection into the page, and a selection written into a
    // contenteditable moves the keyboard there. A composer being mounted (several share a page on the canvas) must not
    // take the keyboard from wherever the user is: it takes it only through focus(), which restores that selection.
    // setRootElement commits with the editor's pending update tags (it adds its own the same way) and runs no transform
    // that could add this one; an empty update would be dropped before the commit, tags and all.
    editor._updateTags.add(SKIP_DOM_SELECTION_TAG)
    editor.setRootElement(el)
    // Two mounts of one composer bind its editor in turn (a tab moving to another card): the one leaving lets go only
    // of a root that is still its own, never of the newer mount's.
    return () => {
      if (editor.getRootElement() === el) editor.setRootElement(null)
    }
  }, [editor])
  useLayoutEffect(() => {
    if (editor !== null) editor.setEditable(editable)
  }, [editor, editable])
  return (
    <div
      ref={ref}
      // Lexical's setRootElement never touches contenteditable; the binding
      // renders it, and setEditable above keeps the editor's own gate in step.
      contentEditable={editor !== null && editable}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      data-composer-input
      {...rest}
    />
  )
}
