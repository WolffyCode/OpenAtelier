/** Keeps a card that throws to its own place: what stands under it shows instead. */
import { Component, type ReactNode } from 'react'

interface CardBoundaryProps {
  readonly cardId: string
  /** Shown once the card threw. */
  readonly fallback: ReactNode
  readonly children: ReactNode
}

/** @see CardBoundaryProps */
export class CardBoundary extends Component<CardBoundaryProps, { readonly hasFailed: boolean }> {
  override state = { hasFailed: false }

  static getDerivedStateFromError(): { hasFailed: boolean } {
    return { hasFailed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.error(`chat card "${this.props.cardId}" could not be drawn`, error)
  }

  override render(): ReactNode {
    return this.state.hasFailed ? this.props.fallback : this.props.children
  }
}
