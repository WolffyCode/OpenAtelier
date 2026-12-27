/** Synthetic inputs passed through Paseo v0.22.4 mapClaudeRunningToolCall, mapClaudeCompletedToolCall and mapClaudeFailedToolCall. */
import type { ToolCallTimelineItem } from '@openatelier/backend-contract'

/** Recorded claude output. */
export const claude = {
  early: {
    type: 'tool_call',
    callId: 'shell',
    name: 'Bash',
    detail: {
      type: 'shell',
      command: '',
    },
    status: 'running',
    error: null,
  },
  running: {
    type: 'tool_call',
    callId: 'shell',
    name: 'Bash',
    detail: {
      type: 'shell',
      command: 'pwd',
    },
    status: 'running',
    error: null,
  },
  done: {
    type: 'tool_call',
    callId: 'shell',
    name: 'Bash',
    detail: {
      type: 'shell',
      command: 'pwd',
      output: 'work',
    },
    status: 'completed',
    error: null,
  },
  failed: {
    type: 'tool_call',
    callId: 'read',
    name: 'Read',
    detail: {
      type: 'read',
      filePath: 'missing.txt',
    },
    status: 'failed',
    error: {
      message: 'Tool call failed',
    },
  },
  deletion: {
    type: 'tool_call',
    callId: 'edit',
    name: 'Edit',
    detail: {
      type: 'edit',
      filePath: 'src/one.ts',
      oldString: 'remove',
    },
    status: 'completed',
    error: null,
  },
  addition: {
    type: 'tool_call',
    callId: 'edit',
    name: 'Edit',
    detail: {
      type: 'edit',
      filePath: 'src/one.ts',
      newString: 'add',
    },
    status: 'completed',
    error: null,
  },
} satisfies Record<string, ToolCallTimelineItem>
