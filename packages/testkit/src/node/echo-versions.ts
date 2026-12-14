/**
 * 两个回声夹具的 v2 和坏的 v3（需求 0246、0295，设计第 13.3 节）：都是盖在夹具 v1 源码拷贝上的覆盖，只写改了的地方，
 * 只在测试里现打、只放进假 GitHub。夹具目录下的源码只有 v1。
 *
 * 小改动按锚点改 v1 的原文：锚点在原文里不是正好一处就抛，v1 一改，用到它的测试马上挂，不会悄悄打出不对的 v2。
 * 新加的整文件（回声卡 v2 的后台部分）放在 `tests/fixtures/plugins/test-echo-card/testing/v2/` 下，那里进不了仓库打的包，原地过类型检查和 lint。
 * 盖好的整份源码由 `echo-versions.test.ts`（host-core）跑一遍类型检查再打包。
 */
import { combineOverlays, type PluginOverlay } from './plugin-fixtures.ts';

const ECHO_SERVICE = 'openatelier.test-echo/echo';
const GREETERS = 'openatelier.test-echo/greeters';
const BADGES = 'openatelier.test-echo-card/badges';
const MANIFEST = 'plugin.json';
const JSON_INDENT = 2;

/**
 * K2 打包时记录器用的替身 ctx 的版本号（`scripts/plugins/record-runtime.ts` 的 `PACKAGING_VERSION`）。坏的 v3 只在不是它的时候
 * 抛错：记录器会真跑 `apply`，无条件抛就打不出包。这是一处耦合：记录器哪天换了这个版本号，v3 就会打不出包（不会悄悄不坏），
 * 用 v3 的测试也要断言它真的起不来；`echo-versions.test.ts`（host-core）钉着那边的值，改了那边这边马上红。
 */
export const RECORDING_VERSION = '0.0.0';

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 在原文里把正好一处 `anchor` 换成 `replacement`；不是正好一处就抛（v1 改了，这份覆盖要跟着改）。 */
function replaceOnce(anchor: string, replacement: string): (original: string) => string {
  return (original) => {
    const count = original.split(anchor).length - 1;
    if (count !== 1) {
      throw new Error(`覆盖的锚点要在原文里正好出现一次，现在是 ${String(count)} 次：${anchor}`);
    }
    return original.replace(anchor, () => replacement);
  };
}

/** 取 JSON 里一层层往下的对象；哪一层不是对象就抛。 */
function objectAt(json: JsonObject, ...keys: readonly string[]): JsonObject {
  let current: unknown = json;
  for (const key of keys) {
    current = isJsonObject(current) ? current[key] : undefined;
  }
  if (!isJsonObject(current)) {
    throw new Error(`覆盖要改的 ${keys.join('.')} 不是对象`);
  }
  return current;
}

/** 取 JSON 对象里的一个数组；不是数组就抛。 */
function arrayAt(json: JsonObject, key: string): unknown[] {
  const value = json[key];
  if (!Array.isArray(value)) {
    throw new Error(`覆盖要改的 ${key} 不是数组`);
  }
  return value;
}

/** 按 JSON 改：读出来、就地改、写回去。 */
function editJson(edit: (json: JsonObject) => void): (original: string) => string {
  return (original) => {
    const json: unknown = JSON.parse(original);
    if (!isJsonObject(json)) {
      throw new Error('覆盖要改的 JSON 不是对象');
    }
    edit(json);
    return `${JSON.stringify(json, null, JSON_INDENT)}\n`;
  };
}

/** 回声服务 v2：回声升到 1.1，`echo` 加可选的 `reverse`（倒着还回去）。 */
export const ECHO_SERVICE_V2: PluginOverlay = {
  // 第 13.3 节表「v2 · 回声服务」：源清单的服务版本跟着契约改成 1.1
  [MANIFEST]: editJson((manifest) => {
    const services = arrayAt(objectAt(manifest, 'provides'), 'services').filter(isJsonObject);
    const echo = services.find((service) => service['name'] === ECHO_SERVICE);
    if (echo === undefined) {
      throw new Error(`源清单里没有提供 ${ECHO_SERVICE}`);
    }
    echo['version'] = '1.1';
  }),
  'src/shared/index.ts': [
    // 第 13.3 节表「v2 · 回声服务」：契约 echo 升到 1.1
    replaceOnce(
      "  version: '1.0',\n  allow: ['system', 'official', 'personal'],",
      "  version: '1.1',\n  allow: ['system', 'official', 'personal'],",
    ),
    // 同上：echo 的入参加可选的 reverse
    replaceOnce(
      'input: z.object({ text: z.string().max(MAX_ECHO_TEXT), greeter: z.string().optional() }),',
      'input: z.object({ text: z.string().max(MAX_ECHO_TEXT), greeter: z.string().optional(), reverse: z.boolean().optional() }),',
    ),
  ],
  'src/host/index.ts': [
    // 同上：实现收 reverse
    replaceOnce(
      'echo: async ({ text, greeter }) => {',
      'echo: async ({ text, greeter, reverse }) => {',
    ),
    // 同上：reverse 为真时倒着还回去
    replaceOnce(
      'return { text: chosen.greet(text), by, version: ctx.self.version, startedAt };',
      [
        'const said = chosen.greet(text);',
        "        const answer = reverse === true ? [...said].toReversed().join('') : said;",
        '        return { text: answer, by, version: ctx.self.version, startedAt };',
      ].join('\n'),
    ),
  ],
};

/**
 * 回声卡 v2：名字「回声卡 v2」；要回声 1.1，卡上加「倒着发」开关；加后台部分，往「回声的说法」里插 loud（变大写）；
 * 徽章多一个「星」。卡里存的内容格式号不变。
 */
export const ECHO_CARD_V2: PluginOverlay = {
  // 第 13.2 节 v2 源清单、第 13.3 节表「v2 · 回声卡」：名字、能力、要回声 1.1、插口子 greeters、徽章多个星、插 loud
  [MANIFEST]: editJson((manifest) => {
    const name = { 'zh-CN': '回声卡 v2', en: 'Echo card v2' };
    manifest['name'] = name;
    // 有了后台部分就必须写能力（设计第 13.2 节）
    manifest['capabilities'] = [
      {
        text: { 'zh-CN': '往回声里加一种说法：变成大写', en: 'Adds a way to echo: in capitals' },
        risk: 'low',
      },
    ];
    const requires = objectAt(manifest, 'requires');
    objectAt(requires, 'services')[ECHO_SERVICE] = '1.1';
    requires['extensionPoints'] = { [GREETERS]: '1.0' };
    const contributes = objectAt(manifest, 'contributes');
    const [cardType] = arrayAt(contributes, 'cardTypes').filter(isJsonObject);
    if (cardType === undefined) {
      throw new Error('源清单里没有卡片种类');
    }
    cardType['title'] = name;
    const extensions = objectAt(contributes, 'extensions');
    arrayAt(extensions, BADGES).push({ id: 'star', label: '星' });
    // 新位置，不用 takes
    extensions[GREETERS] = [{ id: 'loud', title: { 'zh-CN': '大声说', en: 'Loud' } }];
  }),
  // 第 13.3 节表「v2 · 回声卡」「加后台部分」：入口 ./host
  'package.json': editJson((manifest) => {
    objectAt(manifest, 'exports')['./host'] = './src/host/index.ts';
  }),
  // 同上：后台部分整文件，往 greeters 里插 loud
  'src/host/index.ts': {
    copyFrom: 'tests/fixtures/plugins/test-echo-card/testing/v2/src/host/index.ts',
  },
  'i18n/messages.ts': [
    // 第 13.3 节表「v2 · 回声卡」「标题改『回声卡 v2』」
    replaceOnce("    echoCard: '回声卡',", "    echoCard: '回声卡 v2',"),
    replaceOnce("    echoCard: 'Echo card',", "    echoCard: 'Echo card v2',"),
    // 同上「加『倒着发』开关」的文案
    replaceOnce("    bump: '加一',", "    bump: '加一',\n    reverse: '倒着发',"),
    replaceOnce("    bump: 'Add one',", "    bump: 'Add one',\n    reverse: 'Send reversed',"),
  ],
  // 第 13.3 节表「v2 · 回声卡」「徽章多一个『星』」
  'src/client/index.ts': replaceOnce(
    "ctx.extensions.contribute<BadgesPoint>(badgesPoint.name, { id: 'dot', label: '点' });",
    [
      "ctx.extensions.contribute<BadgesPoint>(badgesPoint.name, { id: 'dot', label: '点' });",
      "  ctx.extensions.contribute<BadgesPoint>(badgesPoint.name, { id: 'star', label: '星' });",
    ].join('\n'),
  ),
  'src/client/views/echo-card-view.tsx': [
    // 第 13.3 节表「v2 · 回声卡」「加『倒着发』开关，用 echo 1.1 的 reverse」：开关组件
    replaceOnce(
      "import { Button, TextInput, useModelState, useText, type ViewProps } from '@openatelier/ui';",
      "import { Button, Switch, TextInput, useModelState, useText, type ViewProps } from '@openatelier/ui';",
    ),
    // 同上：开关的状态，只在内存里（内容格式号不变）
    replaceOnce(
      '  const [failure, setFailure] = useState<string>();',
      '  const [failure, setFailure] = useState<string>();\n  const [isReversed, setIsReversed] = useState(false);',
    ),
    // 同上：发送时带上 reverse
    replaceOnce(
      "links.echo.call('echo', { hostId, text: state.text })",
      "links.echo.call('echo', { hostId, text: state.text, reverse: isReversed })",
    ),
    // 同上：开关画在「发送」旁边
    replaceOnce(
      '          {text.send}\n        </Button>\n',
      '          {text.send}\n        </Button>\n        <Switch label={text.reverse} isOn={isReversed} onChange={setIsReversed} />\n',
    ),
  ],
};

/** 在 `apply` 的第一行插一句：真跑起来（不是打包时的记录器）就抛错。 */
function breakApply(signature: string, message: string): (original: string) => string {
  return replaceOnce(
    `${signature} {\n`,
    [
      `${signature} {`,
      `  if (ctx.self.version !== '${RECORDING_VERSION}') {`,
      `    throw new Error('${message}');`,
      '  }',
      '',
    ].join('\n'),
  );
}

/** 坏的回声服务 v3：v2 的基础上，`apply` 故意抛错（系统插件更新起不来，自动换回 v2）。 */
export const ECHO_SERVICE_V3: PluginOverlay = combineOverlays(ECHO_SERVICE_V2, {
  // 第 13.3 节表「v3（坏的）· 回声服务」：apply 里故意抛错
  'src/host/index.ts': breakApply(
    'export function apply(ctx: HostPluginContext): void',
    '回声服务 v3 故意起不来',
  ),
});

/**
 * 回声卡的前端部分一起就抛错（打包时记录登记那一遍照常）：哪一版的回声卡要「起不来」都叠它，端到端、单测不各写一份（需求 0262）。
 */
export const ECHO_CARD_PAGE_CRASH: PluginOverlay = {
  'src/client/index.ts': breakApply(
    'export function apply(ctx: PagePluginContext): void',
    '回声卡故意起不来',
  ),
};

/** 坏的回声卡 v3：v2 的基础上，前端部分的 `apply` 故意抛错（官方插件起不来，自动停用、不自动退回）。 */
// 第 13.3 节表「v3（坏的）· 回声卡」：前端部分 apply 里故意抛错
export const ECHO_CARD_V3: PluginOverlay = combineOverlays(ECHO_CARD_V2, ECHO_CARD_PAGE_CRASH);
