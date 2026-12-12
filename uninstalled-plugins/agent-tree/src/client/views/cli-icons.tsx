// 每个 CLI 自己的图标（需求 0134，维护者决定）：对话行首按对话的提供方 id 出那个 CLI 的图标，用品牌原色，带读屏名字和
// 悬停提示；不认识的提供方（别的 CLI、自己配的模型提供方）出 `fallback`（通用的机器人）。
//
// 两个图形的路径原样取自 LobeHub 图标库（MIT）的 Claude、OpenAI 单色图标；改动是把 React 组件改写成这里的 svg、
// 颜色改成品牌原色，路径没改。它们是 Anthropic、OpenAI 的商标，只用来标「这个对话用的是哪个 CLI」。
// 文件、提交、版权和许可全文、商标说明见插件目录的 THIRD_PARTY_NOTICES.md。
//
// 要撤掉：删掉 CLI_ICONS 里那一项（或整张表），行首就回到机器人；别的文件不认识这些图形和颜色。
import { useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';

const VIEW_BOX = '0 0 24 24';
const FILL_RULE = 'evenodd';
const IMAGE_ROLE = 'img';
const CURRENT_COLOR = 'currentColor';

// 品牌色不是外观令牌：不随主题变，只按底色选官方给的哪一版。
// Claude 橙是 claude.ai 官方图标（https://claude.ai/favicon.svg）的 fill。压在 agent对话树的行底上（卡片底、悬停、
// 选中、选上、选上悬停）深色主题 4.48、3.78、3.33、3.67、3.20，浅色主题 3.12、2.79、2.68、2.74、2.29，浅色只有卡片底够 3:1
const CLAUDE_ORANGE = '#D97757'; // style-tokens: 品牌色，不随主题变，对比度见上
// OpenAI 官方图标包（https://cdn.openai.com/brand/openai-logos.zip）给的是黑、白两版：深色底用白版，浅色底用黑版
const OPENAI_WHITE = '#ffffff'; // style-tokens: OpenAI 官方的白版，用在深色主题
const OPENAI_BLACK = '#000000'; // style-tokens: OpenAI 官方的黑版，用在浅色主题

/** 一个 CLI 的图标：24×24 的路径，压在深色、浅色主题上各用的颜色，读屏名字和悬停提示用的文案。 */
interface CliIconShape {
  readonly path: string;
  readonly color: { readonly onDark: string; readonly onLight: string };
  readonly nameKey: 'cliClaudeCode' | 'cliCodex';
  /** 「Claude 会话 ID」里的简称（需求 0161）。 */
  readonly shortNameKey: 'cliShortClaude' | 'cliCodex';
}

/** 认得的 CLI，按提供方 id（`agent.provider`）。 */
const CLI_ICONS: ReadonlyMap<string, CliIconShape> = new Map([
  [
    'claude',
    {
      path: 'M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z',
      color: { onDark: CLAUDE_ORANGE, onLight: CLAUDE_ORANGE },
      nameKey: 'cliClaudeCode',
      shortNameKey: 'cliShortClaude',
    },
  ],
  [
    'codex',
    {
      path: 'M21.55 10.004a5.416 5.416 0 00-.478-4.501c-1.217-2.09-3.662-3.166-6.05-2.66A5.59 5.59 0 0010.831 1C8.39.995 6.224 2.546 5.473 4.838A5.553 5.553 0 001.76 7.496a5.487 5.487 0 00.691 6.5 5.416 5.416 0 00.477 4.502c1.217 2.09 3.662 3.165 6.05 2.66A5.586 5.586 0 0013.168 23c2.443.006 4.61-1.546 5.361-3.84a5.553 5.553 0 003.715-2.66 5.488 5.488 0 00-.693-6.497v.001zm-8.381 11.558a4.199 4.199 0 01-2.675-.954c.034-.018.093-.05.132-.074l4.44-2.53a.71.71 0 00.364-.623v-6.176l1.877 1.069c.02.01.033.029.036.05v5.115c-.003 2.274-1.87 4.118-4.174 4.123zM4.192 17.78a4.059 4.059 0 01-.498-2.763c.032.02.09.055.131.078l4.44 2.53c.225.13.504.13.73 0l5.42-3.088v2.138a.068.068 0 01-.027.057L9.9 19.288c-1.999 1.136-4.552.46-5.707-1.51h-.001zM3.023 8.216A4.15 4.15 0 015.198 6.41l-.002.151v5.06a.711.711 0 00.364.624l5.42 3.087-1.876 1.07a.067.067 0 01-.063.005l-4.489-2.559c-1.995-1.14-2.679-3.658-1.53-5.63h.001zm15.417 3.54l-5.42-3.088L14.896 7.6a.067.067 0 01.063-.006l4.489 2.557c1.998 1.14 2.683 3.662 1.529 5.633a4.163 4.163 0 01-2.174 1.807V12.38a.71.71 0 00-.363-.623zm1.867-2.773a6.04 6.04 0 00-.132-.078l-4.44-2.53a.731.731 0 00-.729 0l-5.42 3.088V7.325a.068.068 0 01.027-.057L14.1 4.713c2-1.137 4.555-.46 5.707 1.513.487.833.664 1.809.499 2.757h.001zm-11.741 3.81l-1.877-1.068a.065.065 0 01-.036-.051V6.559c.001-2.277 1.873-4.122 4.181-4.12.976 0 1.92.338 2.671.954-.034.018-.092.05-.131.073l-4.44 2.53a.71.71 0 00-.365.623l-.003 6.173v.002zm1.02-2.168L12 9.25l2.414 1.375v2.75L12 14.75l-2.415-1.375v-2.75z',
      color: { onDark: OPENAI_WHITE, onLight: OPENAI_BLACK },
      nameKey: 'cliCodex',
      shortNameKey: 'cliCodex',
    },
  ],
]);

/** 「<CLI> 会话 ID」里 CLI 的简称在字典里的键：维护者定的叫法是「Claude 会话 ID」，不认得的 CLI 写 CLI。 */
export function cliShortNameKeyOf(
  provider: string,
): 'cliShortClaude' | 'cliCodex' | 'cliShortOther' {
  return CLI_ICONS.get(provider)?.shortNameKey ?? 'cliShortOther';
}

/**
 * 对话行首的图标：认得的 CLI 出它自己的图形和颜色（深浅主题按页面的 `color-scheme` 选，见外观），读屏读得到 CLI 的名字，
 * 停上去也写着；别的出 `fallback`。
 */
export function CliIcon(props: {
  readonly provider: string;
  readonly size: number;
  readonly fallback: ReactNode;
}): ReactNode {
  const text = useText(treeMessages);
  const icon = CLI_ICONS.get(props.provider);
  if (icon === undefined) {
    return props.fallback;
  }
  const { onDark, onLight } = icon.color;
  const name = text[icon.nameKey];
  // `fill` 属性是不认 light-dark() 的浏览器（Safari 17.5 以前）的退路，内联样式整条失效时用它：两版同色的用那个颜色，
  // 黑白两版的跟着文字颜色走，深浅主题都看得清
  const fallbackFill = onDark === onLight ? onDark : CURRENT_COLOR;
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={VIEW_BOX}
      fillRule={FILL_RULE}
      fill={fallbackFill}
      style={{ fill: `light-dark(${onLight}, ${onDark})` }}
      role={IMAGE_ROLE}
      aria-label={name}
      data-cli={props.provider}
    >
      <title>{name}</title>
      <path d={icon.path} />
    </svg>
  );
}
