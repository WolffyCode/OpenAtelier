/** Browser Tool plugin: whole-call composition and keyed atomic Tool views. */
export { apply, inject } from './apply.ts'
export { ToolRow, type ToolRowProps } from './tool/components/ToolRow.tsx'
export type { ToolRowState } from './tool/models/tool-call-model.ts'
export type {
  StartedToolCallViewProps, ToolCallCommonProps, ToolCallOwnerProps, ToolCallPhaseProps, ToolCallViewProps,
  ToolHostInfoInjected, ToolTreeProps, UserQuestionPanels, UserQuestionRecord,
} from './contract/slots.ts'
