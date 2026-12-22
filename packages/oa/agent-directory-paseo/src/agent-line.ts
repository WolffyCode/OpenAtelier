/** Requests that change what one agent runs with, one after another. */

/**
 * A change of the mode, the switch to plan first and the approval of a plan each read the agent, then write what follows
 * from it. Side by side one would write from what the other has just replaced, and could bring back a wider mode.
 */
export class AgentLine {
  private readonly last = new Map<string, Promise<void>>()

  /** @param agentId Agent the request changes.
   * @param request Reads the agent and changes it. Starts once every earlier one for the agent is over, however it ended.
   * @returns What it returns.
   */
  run<T>(agentId: string, request: () => Promise<T>): Promise<T> {
    const earlier = this.last.get(agentId)
    const running = earlier === undefined ? request() : earlier.then(request)
    const over = running.then(() => undefined, () => undefined)
    this.last.set(agentId, over)
    void over.then(() => {
      if (this.last.get(agentId) === over) {
        this.last.delete(agentId)
      }
    })
    return running
  }
}
