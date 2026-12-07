import {
  z,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type MessageAttachment,
  type UploadedFileAttachment,
} from '@openatelier/sdk';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { ChatState } from './chat.ts';

/** 已经读回来的图片：路径 → 能直接放进 `<img>` 的内容；正在读的那张是 `null`。 */
export type UploadedImages = Readonly<Record<string, string | null>>;

/** 一张都还没读。 */
export const NO_IMAGES: UploadedImages = {};

/** 选图片时只让选这几种：内部引擎能当图片交给模型的那四种位图。 */
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
// 选择器按这个记「挑附件」上次停在哪，每台电脑分开记
const PICK_ATTACHMENT_MEMORY_KEY = 'openatelier.agents/pick-attachment';

/** 挑附件、去掉附件、读图片。 */
export const ATTACHMENT_COMMANDS = {
  attachFiles: {
    input: z.object({ isImage: z.boolean() }),
    output: z.object({}),
    describe: '经文件选择器在这个对话所在的电脑上挑文件或图片，交给内部引擎存一份并加进草稿',
    visibility: 'public',
    risk: 'safe',
  },
  attachData: {
    input: z.object({
      files: z
        .array(
          z.object({
            name: z.string().min(1),
            mimeType: z.string().min(1),
            data: z.string().min(1),
          }),
        )
        .min(1),
    }),
    output: z.object({}),
    describe: '把粘贴、拖进来的文件（base64）一次交给内部引擎存一份并加进草稿，按给的顺序',
    visibility: 'internal',
    risk: 'safe',
  },
  dropAttachment: {
    input: z.object({ id: z.string().min(1) }),
    output: z.object({}),
    describe: '把草稿上的一个附件去掉',
    visibility: 'internal',
    risk: 'safe',
  },
  readImage: {
    input: z.object({ path: z.string().min(1) }),
    output: z.object({}),
    describe: '把一张图片从 host 上读回来画缩略图；同一张只读一次',
    visibility: 'internal',
    risk: 'read',
  },
} as const satisfies CommandSpecs;

type AttachmentCommands = CommandImplementations<ChatState, typeof ATTACHMENT_COMMANDS>;

/** 草稿上除了这一个之外的附件。 */
function withoutAttachment(
  attachments: readonly MessageAttachment[],
  id: string,
): readonly MessageAttachment[] {
  return attachments.filter((each) => each.kind !== 'uploadedFile' || each.id !== id);
}

/** 把读回来的图片写进状态；实例 `start` 以前、销毁以后什么都不做。 */
export interface ImageLink {
  show: (change: (last: UploadedImages) => UploadedImages) => void;
}

function pickOptionsOf(hostId: ChatState['key']['hostId'], isImage: boolean) {
  const title = isImage ? 'pickImageTitle' : 'pickFileTitle';
  return {
    hostId,
    // 附件要交给这个对话所在的那台电脑上的引擎，只能在那台上挑
    lockHost: true,
    mode: 'files' as const,
    title: chatMessages.ref(title),
    confirmLabel: chatMessages.ref('pickAttachmentConfirm'),
    rememberKey: PICK_ATTACHMENT_MEMORY_KEY,
    ...(isImage
      ? { filters: [{ label: chatMessages.ref('pickImageFilter'), extensions: IMAGE_EXTENSIONS }] }
      : {}),
  };
}

/** 挑附件、去掉附件、读图片的实现，见 {@link ATTACHMENT_COMMANDS}。 */
export function attachmentCommands(ctx: Context, link: ImageLink): AttachmentCommands {
  const reading = new Set<string>();
  return {
    attachFiles: async ({ isImage }, { getState }) => {
      const { key } = getState();
      const picked = await ctx.filePicker.pick(pickOptionsOf(key.hostId, isImage));
      if (picked === null) {
        return {};
      }
      await ctx.conversations.attach(
        key,
        picked.paths.map((path) => ({ kind: 'path' as const, path })),
      );
      return {};
    },
    attachData: async ({ files }, { getState }) => {
      await ctx.conversations.attach(
        getState().key,
        files.map((file) => ({ kind: 'data' as const, ...file })),
      );
      return {};
    },
    dropAttachment: ({ id }, { getState }) => {
      const { key, conversation } = getState();
      const attachments = withoutAttachment(conversation?.draft.attachments ?? [], id);
      ctx.conversations.setDraft(key, { attachments });
      return {};
    },
    readImage: ({ path }, { getState }) => {
      if (reading.has(path)) {
        return {};
      }
      reading.add(path);
      link.show((last) => ({ ...last, [path]: null }));
      const { hostId } = getState().key;
      // 不等它：读回来之前那一格先占位，读不回来就一直是占位
      void ctx.agents
        .call('readUpload', { hostId, path })
        .then(({ data, mimeType }) =>
          link.show((last) => ({ ...last, [path]: `data:${mimeType};base64,${data}` })),
        )
        .catch((error: unknown) => ctx.logger('chat').warn('读图片失败', error));
      return {};
    },
  };
}

/** 草稿上的文件附件（图片也算），按挑的先后。 */
export function uploadedFilesOf(
  attachments: readonly MessageAttachment[],
): readonly UploadedFileAttachment[] {
  return attachments.filter((each) => each.kind === 'uploadedFile');
}
