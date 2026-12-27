/** Keeps what throws while it is drawn to its own place, so that what is registered once for many places goes on in the others. */
import { Component, type ReactNode } from 'react'
import { SlotAssemblyError } from '@deepseek-ai/dsh-client-ui-renderer/client'

/** What stands in for the children once they threw, or how to draw it given a way to try again. */
export type ErrorFallback = ReactNode | ((again: () => void) => ReactNode)

export interface ErrorBoundaryProps {
  /** What is drawn here, for the console. */
  readonly place: string
  /** The children are tried again once this is another value. */
  readonly revision?: unknown
  readonly fallback: ErrorFallback
  readonly children: ReactNode
}

interface ErrorBoundaryState {
  readonly hasFailed: boolean
  readonly revision: unknown
}

/** @see ErrorBoundaryProps */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasFailed: false, revision: this.props.revision }
  private readonly again = () => { this.setState({ hasFailed: false }) }

  static getDerivedStateFromProps({ revision }: ErrorBoundaryProps, state: ErrorBoundaryState): ErrorBoundaryState | null {
    return Object.is(revision, state.revision) ? null : { revision, hasFailed: false }
  }

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    // A slot put together wrongly is a fault of the build, which the window says as a whole.
    if (error instanceof SlotAssemblyError) throw error
    return { hasFailed: true }
  }

  override componentDidCatch(error: unknown): void {
    console.error(`${this.props.place} could not be drawn:`, error)
  }

  override render(): ReactNode {
    const { children, fallback } = this.props
    if (!this.state.hasFailed) return children
    return typeof fallback === 'function' ? fallback(this.again) : fallback
  }
}
