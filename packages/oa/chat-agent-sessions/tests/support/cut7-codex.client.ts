/** Synthetic inputs passed through Paseo v0.22.4 mapCodexToolCallEnvelope and mapCodexPatchNotificationToToolCall. */
import type { ToolCallTimelineItem } from '@openatelier/backend-contract'

/** Recorded codex output. */
export const codex = {
  failed: {
    type: 'tool_call',
    callId: 'shell',
    name: 'shell',
    status: 'failed',
    error: {
      message: 'Exit code 2',
    },
    detail: {
      type: 'shell',
      command: 'false',
      exitCode: 2,
    },
  },
  patch: {
    type: 'tool_call',
    callId: 'patch',
    name: 'apply_patch',
    status: 'completed',
    error: null,
    detail: {
      type: 'edit',
      filePath: 'src/one.ts',
      unifiedDiff: 'diff --git a/src/one.ts b/src/one.ts\n' +
        '--- a/src/one.ts\n' +
        '+++ b/src/one.ts\n' +
        '@@ -1 +1 @@\n' +
        '-old\n' +
        '+new\n' +
        '\n' +
        'diff --git a/src/two.ts b/src/two.ts\n' +
        '--- a/src/two.ts\n' +
        '+++ b/src/two.ts\n' +
        '@@ -2 +2 @@\n' +
        '-old\n' +
        '+new',
    },
  },
} satisfies Record<string, ToolCallTimelineItem>
