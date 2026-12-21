/**
 * v1's tokens for the parts of 2.0 that keep v1's look: put {@link V1_TOKENS_CLASS} on their root, and their rules use
 * only the --v-* names it defines (V1Tokens.module.css). One table for the composer and the conversation tree.
 * @module
 */
import classes from './V1Tokens.module.css'

/** The class of a root whose descendants draw with v1's tokens. */
export const V1_TOKENS_CLASS = classes.v1

/** Shared colors and dimensions for components that inherit the shell's typeface. */
export const V1_METRICS_CLASS = classes.metrics

/** A card's header, on an element with {@link V1_METRICS_CLASS}: its surface and the line at its foot. */
export const CARD_HEAD_CLASS = classes.cardHead

/** A tab in a card's header. */
export const CARD_TAB_CLASS = classes.cardTab

/** The tab a card shows, together with {@link CARD_TAB_CLASS}; blue under an ancestor with `data-focused`. */
export const SHOWN_CARD_TAB_CLASS = classes.shownCardTab
