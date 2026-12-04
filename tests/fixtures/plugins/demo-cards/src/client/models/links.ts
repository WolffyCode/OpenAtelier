import { defineModel, z, type Context } from '@openatelier/sdk';

/** 示例卡片会打开的场景：文本、网页，还有一种没有卡片能显示的视频。 */
export const KINDS = {
  text: 'openatelier.demo/text',
  web: 'openatelier.demo/web',
  video: 'openatelier.demo/video',
} as const;

/** 链接卡里的一条链接：打开哪种场景的哪个东西。 */
export interface LinkItem {
  readonly kind: string;
  readonly title: string;
}

/** 链接卡列出的链接。 */
export const LINK_ITEMS: readonly LinkItem[] = [
  { kind: KINDS.text, title: 'README.md' },
  { kind: KINDS.text, title: 'design.md' },
  { kind: KINDS.web, title: 'openatelier.dev' },
  { kind: KINDS.web, title: 'cordis.dev' },
  { kind: KINDS.video, title: 'demo.mp4' },
];

/** 链接模型：点一条链接就经 `ctx.open` 打开它，交回打开的结果。 */
export const linksModel = defineModel({
  type: 'openatelier.demo/links',
  params: z.object({}),
  commands: {
    open: {
      input: z.object({ kind: z.string().min(1), title: z.string() }),
      output: z.unknown(),
      describe: '打开一条链接：kind 是场景，title 是要打开的东西；返回打开的结果',
      visibility: 'internal',
      risk: 'safe',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return {
      state: {},
      commands: {
        open: ({ kind, title }) => ctx.open.request({ kind, target: { title } }),
      },
    };
  },
});
