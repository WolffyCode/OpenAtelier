import { z } from 'zod';
import { displayTextSchema } from './messages.ts';
import {
  PLUGIN_API_LEVEL,
  PLUGIN_API_MIN_LEVEL,
  type PluginDiagnostic,
  type PluginState,
} from './plugin-api.ts';
import { isPluginId, isTypeId } from './type-id.ts';
import { isCoreVersion } from './version.ts';

/**
 * 插件清单 `plugin.json`（需求 0106）：插件装之前就要知道的事。仓库里每个插件根目录一份，手写；代码只导出 `inject` 和
 * `apply`，id、版本、贡献了哪些组件都只写在这里。
 *
 * 留给以后扩展的口子：
 * - 清单有自己的格式版本 `formatVersion`。同一个格式里只追加可选字段；加必填字段、改字段的含义或类型，格式加一，
 *   在 {@link MANIFEST_UPGRADES} 里写一步转换，旧格式的清单在内存里转成当前格式再用。
 * - 运行时宽容：不认识的字段、贡献种类、分类跳过那一处、记一条诊断，插件照装；`x-` 开头的字段放过不记。仓库里的
 *   合规检查把诊断当错误，拦拼写错误。
 * - 贡献种类是开放的表 {@link CONTRIBUTION_KINDS}，每一项是对象，以后给单项加属性不用改形状。
 */

/** 加载器认得的最高清单格式。 */
export const PLUGIN_MANIFEST_FORMAT = 1;

/** 名字以它开头的字段给作者和工具用，运行时和检查都放过、不解释。 */
export const CUSTOM_FIELD_PREFIX = 'x-';

/** 保留的顶层字段名：现在不用，出现就是清单写错；以后要定义它们，不能让人先占了别的意思。 */
export const RESERVED_MANIFEST_FIELDS = ['requires', 'dependencies', 'permissions'] as const;

/** 「已安装」和以后的商店筛选用的分类，只追加。 */
export const PLUGIN_CATEGORIES = ['cards', 'chat', 'themes', 'files', 'tools', 'dev'] as const;

/** 一个分类，见 {@link PLUGIN_CATEGORIES}。 */
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

/** 一个插件最多写几个分类。 */
export const MAX_PLUGIN_CATEGORIES = 2;

/** `openatelier.` 开头的插件 id 只给出厂清单里的插件用。 */
export const RESERVED_PLUGIN_NAMESPACE = 'openatelier.';

/**
 * 一种贡献：从第几级插件接口起有；是写在清单里声明（对外的承诺，加载器核对登记得对不对得上），还是运行时由加载器
 * 记下来（以后由构建写进产物清单）；单项的 schema；单项里哪个字段是它的 id。
 */
export interface ContributionKind {
  readonly since: number;
  readonly declared: 'manifest' | 'runtime';
  readonly item: z.ZodObject;
  readonly key: string;
}

const typeItem = z.object({ type: z.string().refine(isTypeId, '要写成 <插件 id>/<名字>') });
const idItem = z.object({ id: z.string() });

/**
 * 本机认得的贡献种类，唯一出处，只追加：加一种就把 `PLUGIN_API_LEVEL` 加一、`since` 写新级别。核心的种类名是不带点
 * 和斜杠的短名；以后插件给插件开的种类写成 `<插件 id>/<名字>`，现在不支持，当不认识。
 */
export const CONTRIBUTION_KINDS = {
  /** 组件：卡里的内容，弹层的内容也算；`type` 是它的模型类型 id。 */
  components: { since: 1, declared: 'manifest', item: typeItem, key: 'type' },
  cardTypes: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  settingsTabs: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  overlays: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  shortcuts: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  chatRenderers: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  composerControls: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
  themes: { since: 1, declared: 'runtime', item: idItem, key: 'id' },
} as const satisfies Readonly<Record<string, ContributionKind>>;

/** 一种贡献的名字，见 {@link CONTRIBUTION_KINDS}。 */
export type ContributionKindName = keyof typeof CONTRIBUTION_KINDS;

type DeclaredKindName = {
  [Kind in ContributionKindName]: (typeof CONTRIBUTION_KINDS)[Kind]['declared'] extends 'manifest'
    ? Kind
    : never;
}[ContributionKindName];

/** 一项贡献：一个对象，字段按它那一种的 schema；以后加属性不改形状。 */
export type ContributionItem = Readonly<Record<string, unknown>>;

/** 清单里声明的贡献：本机认得的、写在清单里的每一种都有，没写的是空数组；按种类名查，不写死哪几种。 */
export type PluginContributions = Readonly<Record<string, readonly ContributionItem[]>>;

function isContributionKindName(name: string): name is ContributionKindName {
  return Object.hasOwn(CONTRIBUTION_KINDS, name);
}

function isDeclaredKindName(name: ContributionKindName): name is DeclaredKindName {
  return CONTRIBUTION_KINDS[name].declared === 'manifest';
}

/** 写在清单里声明的贡献种类，从 {@link CONTRIBUTION_KINDS} 里挑出来。 */
export const DECLARED_CONTRIBUTION_KINDS: readonly DeclaredKindName[] = Object.keys(
  CONTRIBUTION_KINDS,
)
  .filter(isContributionKindName)
  .filter(isDeclaredKindName);

/** 清单里某一种声明的贡献的 id（组件是模型类型 id），按表里写的 `key` 取。 */
export function contributionIdsOf(
  manifest: { readonly contributes: PluginContributions },
  kindName: ContributionKindName,
): readonly string[] {
  const { key } = CONTRIBUTION_KINDS[kindName];
  return (manifest.contributes[kindName] ?? []).flatMap((item) => {
    const value = item[key];
    return typeof value === 'string' ? [value] : [];
  });
}

const enginesSchema = z.object({ api: z.number().int().positive() });

// 只管形状；每种贡献的单项和分类的值另外按表查，不认识的跳过
const manifestFieldsSchema = z.object({
  $schema: z.string().optional(),
  formatVersion: z.number().int().positive(),
  id: z.string().refine(isPluginId, '要写成 <作者>.<名字>，全小写、用短横线连词'),
  version: z.string().refine(isCoreVersion, '只写三段，比如 0.3.0；通道由构建加'),
  name: displayTextSchema,
  description: displayTextSchema.optional(),
  icon: z.string().min(1).optional(),
  engines: enginesSchema,
  contract: z.number().int().positive().optional(),
  contributes: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))).optional(),
  categories: z.array(z.string()).max(MAX_PLUGIN_CATEGORIES).optional(),
  license: z.string().min(1).optional(),
  repository: z.string().min(1).optional(),
  homepage: z.url().optional(),
});

type ManifestFields = z.output<typeof manifestFieldsSchema>;

/** 读好的清单，已经是当前格式；不认识的东西都去掉了。 */
export interface PluginManifest extends Omit<
  ManifestFields,
  '$schema' | 'formatVersion' | 'contributes' | 'categories'
> {
  readonly formatVersion: typeof PLUGIN_MANIFEST_FORMAT;
  readonly contributes: PluginContributions;
  readonly categories: readonly PluginCategory[];
}

/** 读清单的结果：能装（带诊断），或者不装（状态和原因）。host 和页面的加载器共用。 */
export type ManifestReading =
  | {
      readonly ok: true;
      readonly manifest: PluginManifest;
      readonly diagnostics: readonly PluginDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly state: Extract<PluginState, 'failed' | 'incompatible'>;
      readonly diagnostics: readonly PluginDiagnostic[];
    };

type RawObject = Readonly<Record<string, unknown>>;

/**
 * 把第 N 版格式的清单转成第 N + 1 版，键是 N。现在只有第 1 版，表是空的；格式加一时在这里加一步。
 */
const MANIFEST_UPGRADES: Readonly<Record<number, (manifest: RawObject) => RawObject>> = {};

function isRawObject(value: unknown): value is RawObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(field: string, message: string): PluginDiagnostic {
  return { code: 'invalid-manifest', params: { field, message } };
}

function failedWith(diagnostics: readonly PluginDiagnostic[]): ManifestReading {
  return { ok: false, state: 'failed', diagnostics };
}

function issuesOf(error: z.ZodError, prefix: string): PluginDiagnostic[] {
  return error.issues.map((issue) =>
    invalid([prefix, ...issue.path.map(String)].filter(Boolean).join('.'), issue.message),
  );
}

// 不认识的键记诊断；`x-` 开头的放过
function unknownFieldsOf(
  value: RawObject,
  known: readonly string[],
  prefix: string,
): PluginDiagnostic[] {
  return Object.keys(value)
    .filter((key) => !known.includes(key) && !key.startsWith(CUSTOM_FIELD_PREFIX))
    .map((key) => ({ code: 'unknown-field', params: { field: prefix + key } }));
}

function upgradeToCurrent(manifest: RawObject, format: number): RawObject | undefined {
  let current = manifest;
  for (let version = format; version < PLUGIN_MANIFEST_FORMAT; version += 1) {
    const upgrade = MANIFEST_UPGRADES[version];
    if (upgrade === undefined) {
      return undefined;
    }
    current = upgrade(current);
  }
  return current;
}

function readCategories(
  categories: readonly string[],
  diagnostics: PluginDiagnostic[],
): PluginCategory[] {
  const known: PluginCategory[] = [];
  for (const category of categories) {
    const match = PLUGIN_CATEGORIES.find((each) => each === category);
    if (match === undefined) {
      diagnostics.push({ code: 'unknown-value', params: { field: 'categories', value: category } });
    } else {
      known.push(match);
    }
  }
  return known;
}

interface DeclaredItems {
  readonly items: readonly ContributionItem[];
  readonly errors: readonly PluginDiagnostic[];
}

// 一种声明的贡献：单项按表里的 schema 查；id 要在本插件的命名空间下、不重复
function readDeclaredItems(
  kindName: DeclaredKindName,
  rawItems: readonly RawObject[],
  manifest: { readonly id: string; readonly diagnostics: PluginDiagnostic[] },
): DeclaredItems {
  const kind: ContributionKind = CONTRIBUTION_KINDS[kindName];
  const known = Object.keys(kind.item.shape);
  const items: ContributionItem[] = [];
  const errors: PluginDiagnostic[] = [];
  const seen = new Set<string>();
  for (const [index, rawItem] of rawItems.entries()) {
    const path = `contributes.${kindName}.${String(index)}`;
    manifest.diagnostics.push(...unknownFieldsOf(rawItem, known, `${path}.`));
    const parsed = kind.item.safeParse(rawItem);
    if (!parsed.success) {
      errors.push(...issuesOf(parsed.error, path));
      continue;
    }
    const value = parsed.data[kind.key];
    const key = typeof value === 'string' ? value : '';
    if (!key.startsWith(`${manifest.id}/`) || seen.has(key)) {
      errors.push(
        invalid(`${path}.${kind.key}`, `「${key}」要以「${manifest.id}/」开头、不能重复`),
      );
      continue;
    }
    seen.add(key);
    items.push(parsed.data);
  }
  return { items, errors };
}

// 按表读贡献：不认识的种类、运行时才记的种类跳过并记诊断；认识的种类里有一项不对，整个清单算写错
function readContributions(
  fields: ManifestFields,
  diagnostics: PluginDiagnostic[],
): { readonly contributes: PluginContributions; readonly errors: readonly PluginDiagnostic[] } {
  const contributes: Record<string, readonly ContributionItem[]> = Object.fromEntries(
    DECLARED_CONTRIBUTION_KINDS.map((kindName) => [kindName, []]),
  );
  const errors: PluginDiagnostic[] = [];
  for (const [kindName, rawItems] of Object.entries(fields.contributes ?? {})) {
    if (!isContributionKindName(kindName)) {
      diagnostics.push({ code: 'unknown-contribution-kind', params: { kind: kindName } });
    } else if (!isDeclaredKindName(kindName)) {
      diagnostics.push({ code: 'undeclarable-contribution-kind', params: { kind: kindName } });
    } else {
      const { since } = CONTRIBUTION_KINDS[kindName];
      if (since > fields.engines.api) {
        diagnostics.push({ code: 'contribution-above-api', params: { kind: kindName, since } });
      }
      const read = readDeclaredItems(kindName, rawItems, { id: fields.id, diagnostics });
      contributes[kindName] = read.items;
      errors.push(...read.errors);
    }
  }
  return { contributes, errors };
}

function readCurrentFormat(raw: RawObject): ManifestReading {
  const reserved = RESERVED_MANIFEST_FIELDS.filter((field) => Object.hasOwn(raw, field));
  if (reserved.length > 0) {
    return failedWith(reserved.map((field) => invalid(field, '保留的字段名，现在不能用')));
  }
  const parsed = manifestFieldsSchema.safeParse(raw);
  if (!parsed.success) {
    return failedWith(issuesOf(parsed.error, ''));
  }
  const diagnostics = unknownFieldsOf(raw, Object.keys(manifestFieldsSchema.shape), '');
  const rawEngines = raw['engines'];
  if (isRawObject(rawEngines)) {
    diagnostics.push(...unknownFieldsOf(rawEngines, Object.keys(enginesSchema.shape), 'engines.'));
  }
  const { $schema: _schema, contributes: _contributes, categories, ...fields } = parsed.data;
  const read = readContributions(parsed.data, diagnostics);
  if (read.errors.length > 0) {
    return failedWith(read.errors);
  }
  const manifest: PluginManifest = {
    ...fields,
    formatVersion: PLUGIN_MANIFEST_FORMAT,
    contributes: read.contributes,
    categories: readCategories(categories ?? [], diagnostics),
  };
  return { ok: true, manifest, diagnostics };
}

/**
 * 读一份清单（`plugin.json` 的内容）。格式比本机新：不装，`incompatible`；旧：转成当前格式再读；保留字段、认识的字段
 * 写错、认识的贡献种类里有一项不对：不装，`failed`；不认识的字段、贡献种类、分类：跳过那一处，记诊断，照装。
 * 只看清单本身；插件接口级别、命名空间由加载器另查（{@link apiCompatibilityOf}、{@link isReservedPluginId}）。
 */
export function readPluginManifest(raw: unknown): ManifestReading {
  if (!isRawObject(raw)) {
    return failedWith([invalid('', '清单要是一个 JSON 对象')]);
  }
  const format = raw['formatVersion'];
  if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) {
    return failedWith([invalid('formatVersion', '要写清单格式版本，现在是 1')]);
  }
  if (format > PLUGIN_MANIFEST_FORMAT) {
    return {
      ok: false,
      state: 'incompatible',
      diagnostics: [
        { code: 'format-too-new', params: { format, supported: PLUGIN_MANIFEST_FORMAT } },
      ],
    };
  }
  const current = upgradeToCurrent(raw, format);
  if (current === undefined) {
    return failedWith([{ code: 'format-too-old', params: { format } }]);
  }
  return readCurrentFormat(current);
}

/**
 * 插件能不能在这个软件上跑：要的接口级别（清单的 `engines.api`）不高于本机的，构建时的级别（产物清单的 `build.api`，
 * 从源码装的没有）不低于本机还认的最老一级。能跑返回 `null`，不能跑返回原因。
 */
export function apiCompatibilityOf(levels: {
  readonly required: number;
  readonly built?: number;
}): PluginDiagnostic | null {
  if (levels.required > PLUGIN_API_LEVEL) {
    return {
      code: 'api-too-new',
      params: { required: levels.required, available: PLUGIN_API_LEVEL },
    };
  }
  if (levels.built !== undefined && levels.built < PLUGIN_API_MIN_LEVEL) {
    return { code: 'api-too-old', params: { built: levels.built, minimum: PLUGIN_API_MIN_LEVEL } };
  }
  return null;
}

/** id 是不是在只给出厂插件用的 `openatelier.` 命名空间里。 */
export function isReservedPluginId(id: string): boolean {
  return id.startsWith(RESERVED_PLUGIN_NAMESPACE);
}

// 写清单时的严格写法：只认本机认得的字段、声明的贡献种类和分类，跟仓库里的合规检查一致；运行时不用它
function authoringSchema() {
  const contributes = z.strictObject(
    Object.fromEntries(
      DECLARED_CONTRIBUTION_KINDS.map((kindName) => [
        kindName,
        z.array(z.strictObject(CONTRIBUTION_KINDS[kindName].item.shape)).optional(),
      ]),
    ),
  );
  return z.strictObject({
    ...manifestFieldsSchema.shape,
    formatVersion: z.literal(PLUGIN_MANIFEST_FORMAT),
    engines: z.strictObject(enginesSchema.shape),
    contributes: contributes.optional(),
    categories: z.array(z.enum(PLUGIN_CATEGORIES)).max(MAX_PLUGIN_CATEGORIES).optional(),
  });
}

// 不许多字段的对象都放过 x- 开头的字段
function allowCustomFields(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(allowCustomFields);
  }
  if (!isRawObject(node)) {
    return node;
  }
  const entries = Object.entries(node).map(([key, value]) => [key, allowCustomFields(value)]);
  const result: Record<string, unknown> = Object.fromEntries(entries);
  if (result['additionalProperties'] === false) {
    result['patternProperties'] = { [`^${CUSTOM_FIELD_PREFIX}`]: {} };
  }
  return result;
}

/**
 * 给编辑器补全、提示用的 JSON Schema（仓库里的 `packages/sdk/plugin.schema.json` 就是它，清单的 `$schema` 指过去）：
 * 按写清单时的严格写法，不认识的字段算错、`x-` 开头的放过。
 */
export function pluginManifestJsonSchema(): unknown {
  return allowCustomFields(z.toJSONSchema(authoringSchema(), { io: 'input' }));
}
