import type { DisplayText } from '@openatelier/protocol';

/**
 * 提供方报的「这台主机有没有这项能力」（需求 0238，设计第 5.3 节）：在 `provide` 时报，之后能改；没有时门面是
 * `unavailable`，不算起不来。
 */
export type CapabilityReport =
  { readonly available: true } | { readonly available: false; readonly reason: DisplayText };
