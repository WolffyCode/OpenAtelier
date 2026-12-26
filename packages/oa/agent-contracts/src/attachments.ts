/** Structured prompt attachments retained by the Host. */

/** Receipt for bytes stored by the Host. Names alone do not identify an upload. */
export interface UploadedFileBlock {
  readonly type: 'uploaded_file'
  readonly id: string
  readonly fileName: string
  readonly mimeType: string
  readonly size: number
  readonly path: string
  readonly role?: 'image' | undefined
}

interface ForgeResource {
  readonly forge: string
  readonly number: number
  readonly title: string
  readonly url: string
  readonly body?: string | null | undefined
  readonly projectPath?: string | undefined
}

/** An issue selected from a repository. */
export interface ForgeIssueBlock extends ForgeResource {
  readonly type: 'forge_issue'
  readonly mimeType: 'application/paseo-forge-issue'
}

/** A change request and the branches it compares, when known. */
export interface ForgeChangeRequestBlock extends ForgeResource {
  readonly type: 'forge_change_request'
  readonly mimeType: 'application/paseo-forge-change-request'
  readonly baseRefName?: string | null | undefined
  readonly headRefName?: string | null | undefined
}

/** Attachments passed as structured data alongside the prompt text. */
export type NativeAttachment = UploadedFileBlock | ForgeIssueBlock | ForgeChangeRequestBlock
