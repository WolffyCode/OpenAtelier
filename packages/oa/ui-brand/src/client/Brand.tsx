import type { ReactNode } from 'react'

/** Neutral placeholder shared by the collapsed sidebar and blank conversation.
 * @param props - Size supplied by the slot owner.
 * @returns An initial in the surrounding text color.
 */
export function BrandMark({ size }: { size: number }) {
  return <svg data-oa-mark="" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
    <path d="M4 20 12 4l8 16M7 14h10" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" />
  </svg>
}

/** Keep the conversation and composer mounted without a decorative layer.
 * @param props - Content supplied by the conversation.
 * @returns The existing content.
 */
export function HeroFrame({ children }: { children: ReactNode }) {
  return <>{children}</>
}

/** Sidebar title shared by all channels.
 * @returns The product title from the client build.
 */
export function BrandName() {
  return <span data-oa-name="">{process.env.DSH_CLIENT_PRODUCT_NAME}</span>
}
