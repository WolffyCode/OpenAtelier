import type { LocalApi } from '@openatelier/contracts-plugin'

/** The running host reports its origin. A missing or invalid version is null.
 * Source checkouts never have a build. Packages report both fields together or neither. */
export type UpdateState = {
  hostId: string
  channel: 'alpha' | 'beta'
  current: { source: 'package' | 'source'; version: string | null; build: string | null }
  revision: number
  phase: 'unsupported'
  reason: 'noFeed'
  canUpdate: false
}

/** Application updates use the authenticated page, independently of the save-before-replacement feed. */
export const updateApis = {
  state: {
    type: 'subscribe', id: 'oa:update.state', permission: 'oa:app.manage', summary: '查看当前版本和软件更新状态',
    input: { type: 'object', properties: {} },
    output: {
      type: 'object', required: ['hostId', 'channel', 'current', 'revision', 'phase', 'reason', 'canUpdate'],
      properties: {
        hostId: { type: 'string' },
        channel: { type: 'string', enum: ['alpha', 'beta'] },
        current: {
          type: 'object', required: ['source', 'version', 'build'],
          properties: {
            source: { type: 'string', enum: ['package', 'source'] },
            version: { type: 'string', nullable: true },
            build: { type: 'string', nullable: true },
          },
        },
        revision: { type: 'integer' },
        phase: { type: 'string', enum: ['unsupported'] },
        reason: { type: 'string', enum: ['noFeed'] },
        canUpdate: { type: 'boolean', enum: [false] },
      },
    },
  },
} satisfies Record<string, LocalApi>
