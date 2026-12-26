/**
 * OpenAtelier agent protocol types. The package root exists because every workspace package has an entry module;
 * consumers import the narrow subpaths such as `./ids`.
 * @module @openatelier/agent-contracts
 */
export type { OaSessionId } from './ids.ts'
export type { NativeAttachment, UploadedFileBlock, ForgeIssueBlock, ForgeChangeRequestBlock } from './attachments.ts'
