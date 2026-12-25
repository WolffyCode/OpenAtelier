/** What the inline code page offers the test that opens it. */
declare global {
  interface Window {
    /** Draw one reply in a column of this width. */
    oaShowReply?: (text: string, width: number, variant: 'body' | 'compact') => void
  }
}

export {}
