interface Exit {
  /** Store what the user did last. */
  save(): Promise<void>
  /** Resolves once the application has agreed to stop. */
  request(): Promise<unknown>
  /** Take the workspace down before its terminals and conversations end, or their tabs would close with them. */
  leave(): void
  /** Everything has stopped. */
  done(): void
}

/** Quit the application from one of its pages. The connection is the last thing it closes, so losing it means the end. */
export function quitting(exit: Exit) {
  let isAsked = false
  let hasLeft = false
  let isDone = false
  function leave() {
    if (hasLeft) return
    hasLeft = true
    exit.leave()
  }
  return {
    async quit() {
      await exit.save()
      isAsked = true
      try {
        await exit.request()
      } catch (error) {
        // The answer can be lost with the connection.
        if (isDone) return
        isAsked = false
        throw error
      }
      leave()
    },
    /** @returns Whether the lost connection was the end of a quit rather than a failure. */
    disconnected() {
      if (!isAsked || isDone) return isDone
      isDone = true
      leave()
      exit.done()
      return true
    },
  }
}
