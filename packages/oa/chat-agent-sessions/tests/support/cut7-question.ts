/** Synthetic inputs passed through Paseo v0.22.4 mapCodexQuestionRequestToToolCall. */
import type { ToolCallTimelineItem } from '@openatelier/backend-contract'

/** Recorded question output. */
export const question = {
  type: 'tool_call',
  callId: 'ask',
  name: 'request_user_input',
  detail: {
    type: 'plain_text',
    text: 'Mode: Which mode?\n\nPrivate: Enter code\n\nAnswers:\n\nmode: visible-answer\nhidden: hidden-answer',
    icon: 'brain',
  },
  metadata: {
    questions: [
      {
        id: 'mode',
        header: 'Mode',
        question: 'Which mode?',
        options: [],
      },
      {
        id: 'hidden',
        header: 'Private',
        question: 'Enter code',
        options: [],
        isSecret: true,
      },
    ],
    answers: {
      mode: [
        'visible-answer',
      ],
      hidden: [
        'hidden-answer',
      ],
    },
  },
  status: 'completed',
  error: null,
} satisfies ToolCallTimelineItem
