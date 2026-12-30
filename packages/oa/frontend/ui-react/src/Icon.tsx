import { createElement, type ReactNode } from 'react'
import { drawing, type DrawnPart } from '@openatelier/frontend-ui-base'

/** A name from the one table of drawings. An unknown one draws a warning. */
export type IconName = string

/** `stroke-width` is `strokeWidth` in React. */
function properties(attributes: Readonly<Record<string, string>>) {
  return Object.fromEntries(Object.entries(attributes).map(([name, value]) =>
    [name.replace(/-(\w)/gu, (_, letter: string) => letter.toUpperCase()), value]))
}
function draw(parts: readonly DrawnPart[]): ReactNode[] {
  return parts.map(([tag, attributes, nested], index) => createElement(tag, { key: index, ...properties(attributes) }, ...draw(nested)))
}

interface IconProps {
  readonly name: IconName
  readonly size?: number
  readonly className?: string | undefined
}

export function Icon({ name, size = 16, className }: IconProps) {
  const { attributes, parts } = drawing(name, size)
  return <svg {...properties(attributes)} className={className} aria-hidden="true" data-oa-icon={name}>{draw(parts)}</svg>
}
