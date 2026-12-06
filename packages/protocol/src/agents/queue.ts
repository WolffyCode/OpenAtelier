import { z } from 'zod';
import { uploadedFileAttachmentSchema } from './agent.ts';

/** 带切换的排队消息要换到的提供方，以及给它选的模型、模式、思考强度。照内部引擎的 QueuedProviderSwitch。 */
export const providerChoiceSchema = z.object({
  provider: z.string().min(1),
  model: z.string().nullable().optional(),
  modeId: z.string().nullable().optional(),
  thinkingOptionId: z.string().nullable().optional(),
});

/** 提供方和它的设置，见 {@link providerChoiceSchema}。 */
export type ProviderChoice = z.output<typeof providerChoiceSchema>;

/**
 * 一条排着队的消息。照内部引擎的 QueuedAgentMessagePayload，去掉 `sender`（我们只有用户自己发）、`seq`、附件。
 * `held` 为真表示停止之后被挂起：不丢、不自己发，等下一条消息时一起发。
 */
export const queuedMessageSchema = z.object({
  id: z.string().min(1),
  enqueuedAt: z.string(),
  text: z.string(),
  held: z.boolean(),
  state: z.enum(['queued', 'dispatching']),
  /** 带切换的排队项：它和它后面的消息发给这个提供方。 */
  providerSwitch: providerChoiceSchema.optional(),
  /** 随它排着的文件（图片也是），撤回时能原样放回草稿；没有时不带。 */
  attachments: z.array(uploadedFileAttachmentSchema).optional(),
});

/** 一条排着队的消息，见 {@link queuedMessageSchema}。 */
export type QueuedMessage = z.output<typeof queuedMessageSchema>;

/** 一个对话的排队：整个队列是否挂起，以及每一条。排队由内部引擎持有，所有客户端看到同一份。 */
export const queueStateSchema = z.object({
  held: z.boolean(),
  items: z.array(queuedMessageSchema),
});

/** 一个对话的排队，见 {@link queueStateSchema}。 */
export type QueueState = z.output<typeof queueStateSchema>;
