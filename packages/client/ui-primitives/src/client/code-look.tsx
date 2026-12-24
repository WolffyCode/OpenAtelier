/** How the code blocks of a part of the page are drawn: whoever owns the part says so, and every block in it follows. */
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { DEFAULT_CODE_LOOK, type CodeLook, type CodeThemeId } from '@deepseek-ai/dsh-util-code-language'
import {
  codeThemeSurface, drawnCodeTheme, grammarLoadCount, subscribeGrammarLoaded, type CodeThemeSurface,
} from './markdown/highlight.ts'

const CodeLookContext = createContext<CodeLook>(DEFAULT_CODE_LOOK)

/**
 * Draw the code below in one look.
 * @param props.look - the theme, line numbers and wrapping; a new one redraws the blocks.
 * @param props.children - the tree it serves.
 * @returns the provider.
 */
export function CodeLookProvider({ look, children }: { readonly look: CodeLook; readonly children: ReactNode }): ReactNode {
  return <CodeLookContext value={look}>{children}</CodeLookContext>
}

/** What {@link AppearanceScope} draws by; `ctx.appearance.look(id)` gives it for a component. */
export interface AppearanceScopeLook {
  /** CSS variables of the sizes and fonts the component set itself. */
  readonly variables: Readonly<Record<string, string>>
  readonly code: CodeLook
}

/**
 * The element around a component that can set text and code for itself. What is in it reads the same variables as
 * everywhere, and need not know whose values they are.
 * @param props.look - the component's look.
 * @param props.className - the class of the element.
 * @param props.children - the component.
 * @returns the element.
 */
export function AppearanceScope({ look, className, children }: {
  readonly look: AppearanceScopeLook
  readonly className?: string | undefined
  readonly children: ReactNode
}): ReactNode {
  return <div className={className} style={look.variables} data-appearance-scope="">
    <CodeLookProvider look={look.code}>{children}</CodeLookProvider>
  </div>
}

/**
 * Read how code is drawn here.
 * @returns the look of the nearest owner.
 */
export function useCodeLook(): CodeLook {
  return useContext(CodeLookContext)
}

/** The theme code is drawn in now. */
export interface DrawnCodeTheme extends CodeThemeSurface {
  /** The theme picked here, or the default one while that is loading. */
  readonly theme: CodeThemeId
}

/**
 * Read the theme code is drawn in here, again once the one picked has loaded.
 * @returns the theme, its background and its plain text color.
 */
export function useCodeTheme(): DrawnCodeTheme {
  const { theme: picked } = useCodeLook()
  const loaded = useSyncExternalStore(subscribeGrammarLoaded, grammarLoadCount, grammarLoadCount)
  return useMemo(() => ({ theme: drawnCodeTheme(picked), ...codeThemeSurface(picked) }), [picked, loaded])
}
