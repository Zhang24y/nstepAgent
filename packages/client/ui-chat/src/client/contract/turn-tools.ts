/** Tool views that stand in the turn instead of folding into its process disclosure. */

/** Keeps chosen tool cards readable in a completed turn, the way reply rows stay. */
export interface ChatTurnTools {
  /**
   * Keep a tool's call card in the turn, outside the folded process of a completed turn.
   * @param toolName - the tool's wire name, as its keyed toolview is registered.
   * @returns unregister; the tool's cards then fold with the process again.
   */
  keepInTurn(toolName: string): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Tool views kept in the turn. Provided by Chat; empty until a plugin registers a tool. */
    chatTurnTools: ChatTurnTools
  }
}
