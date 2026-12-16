/**
 * The conversation kind's own glyph, as S8 has each component plugin bring one: IntelliJ Platform expui github/comment
 * adapted to JSX. Every other icon comes from the one table in `@openatelier/ui-brand/client/icons`. See packages/oa/NOTICE.
 * @module
 */
export function ChatIcon({ size }: { readonly size: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden='true'>
    <path d="M9.31235 10.6096C9.22369 10.5386 9.11354 10.5 9 10.5H4C3.17157 10.5 2.5 9.82843 2.5 9V4C2.5 3.17157 3.17157 2.5 4 2.5H12C12.8284 2.5 13.5 3.17157 13.5 4V13.9597L9.31235 10.6096Z" stroke="currentColor" strokeLinejoin="round" />
  </svg>
}
