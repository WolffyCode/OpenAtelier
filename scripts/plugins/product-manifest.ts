/**
 * 产物清单（需求 0241，设计第 3.2、3.3、8.2 节）：源清单的打包检查，加上构建出来的部分、在 Node 里记下的登记，合成
 * 产物清单里不随发布变的那部分（`version`、`build`、`changes`、`files`、`fingerprint` 由打包命令最后补）。
 * 记下的和源清单里写的合起来；同一样东西两边写得不一样，打包失败——作者不写两份，写了两份就得一致。
 */
import {
  activationOf,
  cardTypeEntrySchema,
  pluginIdOfService,
  settingsContributionProblems,
  type ExtensionPointSpec,
  type PluginPart,
  type ProductManifest,
  type Registrations,
  serviceContractDescriptionSchema,
  type SourceManifest,
  sourceManifestSchema,
  unknownManifestFields,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { canonicalJson } from './fingerprint.ts';
import type { PluginEntries } from './plugin-directory.ts';
import type { RecordedSide, Recording, SideRecording } from './record-runtime.ts';
import type { SettingsPagesPoint } from './settings-pages-point.ts';

/** 产物清单里打包时就定下、不随发布变的部分。 */
export type ProductCore = Pick<
  ProductManifest,
  Exclude<KnownKeyOf<ProductManifest>, 'version' | 'build' | 'changes' | 'files' | 'fingerprint'>
>;

// 产物清单是 loose 对象，类型带 `[x: string]: unknown`；Omit 会把具名的键一起丢掉，只挑具名的
type KnownKeyOf<Type> = keyof {
  [Key in keyof Type as string extends Key ? never : Key]: Type[Key];
};

/** 合成的结果：成了，或者一串说清哪里不对的问题。 */
export type ProductCoreResult =
  | { readonly ok: true; readonly manifest: ProductCore }
  | { readonly ok: false; readonly problems: readonly string[] };

/** 合成要的东西：原始的源清单、入口、构建有没有出 CSS、记下的登记、两侧的导入。 */
export interface ProductInputs {
  readonly rawManifest: unknown;
  readonly entries: PluginEntries;
  readonly hasStyle: boolean;
  readonly recording: Extract<Recording, { ok: true }>;
  readonly imports: ProductManifest['imports'];
  /** 设置挂页的口子：往设置挂了页的，`requires.extensionPoints` 自动补上它（需求 0270）。 */
  readonly settingsPagesPoint: SettingsPagesPoint;
}

const SYSTEM_POINT_FIELDS = ['allow', 'takeover', 'risk'] as const;

type Problems = string[];

/** 源清单 `provides.services` 的一项。 */
type ServiceDeclaration = NonNullable<NonNullable<SourceManifest['provides']>['services']>[number];

/** 源清单的打包检查：第 2 版 schema，不认识的字段（`x-` 开头的放过）也算错。 */
export function checkSourceManifest(
  raw: unknown,
): { ok: true; manifest: SourceManifest } | { ok: false; problems: Problems } {
  const parsed = sourceManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `源清单 ${issue.path.map(String).join('.') || '(整份)'}：${issue.message}`,
    );
    return { ok: false, problems };
  }
  const unknown = unknownManifestFields(parsed.data, sourceManifestSchema);
  if (unknown.length > 0) {
    return { ok: false, problems: unknown.map((field) => `源清单里不认识的字段 ${field}`) };
  }
  return { ok: true, manifest: parsed.data };
}

function partsOf(entries: PluginEntries, hasStyle: boolean): PluginPart[] {
  const parts: PluginPart[] = [];
  if (entries.page !== undefined) {
    parts.push('page');
  }
  if (hasStyle) {
    parts.push('style');
  }
  if (entries.host !== undefined) {
    parts.push('host');
  }
  if (entries.shared !== undefined) {
    parts.push('shared');
  }
  return parts;
}

function sideHasCode(side: RecordedSide, parts: readonly PluginPart[]): boolean {
  return parts.includes(side);
}

// 系统插件开的口子 `allow`、`takeover`、`risk` 必须写；口子写在哪一侧，那一侧要有代码
function checkExtensionPointDeclarations(
  manifest: SourceManifest,
  parts: readonly PluginPart[],
): Problems {
  const problems: Problems = [];
  for (const point of manifest.provides?.extensionPoints ?? []) {
    const missing = SYSTEM_POINT_FIELDS.filter((field) => point[field] === undefined);
    if (manifest.kind === 'system' && missing.length > 0) {
      problems.push(`系统插件开的口子 ${point.name} 要写 ${missing.join('、')}`);
    }
    if (!sideHasCode(point.side, parts)) {
      problems.push(`口子 ${point.name} 写在 ${point.side} 一侧，可插件没有这一部分`);
    }
  }
  return problems;
}

/** 源清单的声明跟构建出来的部分对得上：口子、服务写在哪一侧那一侧要有代码；有后台部分要写能力。 */
function checkDeclarations(manifest: SourceManifest, parts: readonly PluginPart[]): Problems {
  const problems = checkExtensionPointDeclarations(manifest, parts);
  for (const service of manifest.provides?.services ?? []) {
    if (!sideHasCode(service.side, parts)) {
      problems.push(`服务 ${service.name} 写在 ${service.side} 一侧，可插件没有这一部分`);
    }
  }
  if (parts.includes('host') && (manifest.capabilities ?? []).length === 0) {
    problems.push('有后台部分要写 capabilities：它会在这台电脑上做什么');
  }
  return problems;
}

function recordedSides(recording: ProductInputs['recording']): [RecordedSide, SideRecording][] {
  return (['page', 'host'] as const).flatMap((side) => {
    const sideRecording = recording.sides[side];
    return sideRecording === undefined
      ? []
      : [[side, sideRecording] as [RecordedSide, SideRecording]];
  });
}

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

/** 两份按 key 合起来：只在一边的照收，两边都有的要一样。 */
function mergeByKey<Item>(input: {
  readonly what: string;
  readonly declared: readonly Item[];
  readonly recorded: readonly Item[];
  readonly keyOf: (item: Item) => string;
  readonly problems: Problems;
  /** 源清单里写的哪部分要跟代码里登记的一样；不给就是整条。 */
  readonly comparableOf?: (declared: Item) => unknown;
}): Item[] {
  const comparableOf = input.comparableOf ?? ((declared: Item) => declared);
  const merged = new Map(input.declared.map((item) => [input.keyOf(item), item]));
  for (const item of input.recorded) {
    const key = input.keyOf(item);
    const declared = merged.get(key);
    if (declared !== undefined && !sameJson(comparableOf(declared), item)) {
      input.problems.push(`${input.what} ${key}：源清单里写的跟代码里登记的不一样`);
      continue;
    }
    // 两边都有时留源清单那份：比过的部分一样，它还多着只写在源清单里的字段（比如 takes）
    if (declared === undefined) {
      merged.set(key, item);
    }
  }
  return [...merged.values()];
}

// 代码里提供的一个服务要在源清单里声明过（标题只在那里），版本、哪一侧对得上；系统插件的契约要写 allow
function checkRecordedService(input: {
  readonly manifest: SourceManifest;
  readonly side: RecordedSide;
  readonly service: SideRecording['services'][number];
}): { declaration?: ServiceDeclaration; problem?: string } {
  const { manifest, side, service } = input;
  const declaration = (manifest.provides?.services ?? []).find(
    (each) => each.name === service.name,
  );
  if (declaration === undefined) {
    return { problem: `代码里提供了服务 ${service.name}，源清单 provides.services 没声明` };
  }
  if (declaration.version !== service.version || declaration.side !== side) {
    return {
      problem: `服务 ${service.name}：源清单写 ${declaration.side} 一侧 ${declaration.version}，代码里是 ${side} 一侧 ${service.version}`,
    };
  }
  if (manifest.kind === 'system' && service.contract.allow === undefined) {
    return { problem: `系统插件的服务 ${service.name} 要在契约里写 allow` };
  }
  return { declaration };
}

function mergeServices(
  manifest: SourceManifest,
  recording: ProductInputs['recording'],
  problems: Problems,
): Registrations['services'] {
  const services: Registrations['services'] = [];
  for (const [side, sideRecording] of recordedSides(recording)) {
    for (const service of sideRecording.services) {
      const checked = checkRecordedService({ manifest, side, service });
      if (checked.problem !== undefined) {
        problems.push(checked.problem);
      }
      if (checked.declaration !== undefined) {
        const contract = serviceContractDescriptionSchema.parse(service.contract);
        services.push({ ...checked.declaration, contract });
      }
    }
  }
  const missing = (manifest.provides?.services ?? []).filter(
    (declaration) => !services.some((service) => service.name === declaration.name),
  );
  problems.push(...missing.map(({ name }) => `源清单声明了服务 ${name}，代码里没有 provide`));
  return services;
}

function mergeExtensionPoints(
  manifest: SourceManifest,
  recording: ProductInputs['recording'],
  problems: Problems,
): Registrations['extensionPoints'] {
  return (manifest.provides?.extensionPoints ?? []).flatMap((point: ExtensionPointSpec) => {
    const contract = recording.extensionPoints[point.name];
    if (contract === undefined) {
      problems.push(`口子 ${point.name} 的契约（defineExtensionPoint 的结果）要从某个入口导出`);
      return [];
    }
    if (contract.version !== point.version) {
      problems.push(`口子 ${point.name}：源清单写 ${point.version}，契约是 ${contract.version}`);
      return [];
    }
    return [{ ...point, entry: contract.entry }];
  });
}

function recordedExtensionsOf(
  recording: ProductInputs['recording'],
): Map<string, { id: string; [field: string]: unknown }[]> {
  const byPoint = new Map<string, { id: string; [field: string]: unknown }[]>();
  for (const [, sideRecording] of recordedSides(recording)) {
    for (const [point, entries] of Object.entries(sideRecording.extensions)) {
      const withIds = entries.map((entry) => ({ ...entry, id: String(entry['id']) }));
      byPoint.set(point, [...(byPoint.get(point) ?? []), ...withIds]);
    }
  }
  return byPoint;
}

// 能往里插的口子：自己开的，加上 requires.extensionPoints 里写了版本的
function knownExtensionPointsOf(manifest: SourceManifest): Set<string> {
  const ownPoints = (manifest.provides?.extensionPoints ?? []).map((point) => point.name);
  return new Set([...ownPoints, ...Object.keys(manifest.requires?.extensionPoints ?? {})]);
}

function mergeExtensions(
  manifest: SourceManifest,
  recording: ProductInputs['recording'],
  problems: Problems,
): Registrations['extensions'] {
  const declared = manifest.contributes?.extensions ?? {};
  const recordedByPoint = recordedExtensionsOf(recording);
  const knownPoints = knownExtensionPointsOf(manifest);
  const points = [...new Set([...Object.keys(declared), ...recordedByPoint.keys()])].toSorted();
  const extensions: Registrations['extensions'] = {};
  for (const point of points) {
    if (!knownPoints.has(point)) {
      problems.push(`往口子 ${point} 里插了东西，要在 requires.extensionPoints 里写它的版本`);
    }
    extensions[point] = mergeByKey({
      what: `口子 ${point} 的条目`,
      declared: declared[point] ?? [],
      recorded: recordedByPoint.get(point) ?? [],
      keyOf: (entry) => entry.id,
      problems,
      // takes（要顶替谁）只写在源清单里，代码登记的条目里没有它（设计第 13.4 节 tester.greeter-takes）
      comparableOf: ({ takes: _takes, ...entry }) => entry,
    });
  }
  return extensions;
}

function checkUses(
  manifest: SourceManifest,
  recording: ProductInputs['recording'],
  problems: Problems,
): ProductManifest['inject'] {
  const allowed = new Set([
    ...Object.keys(manifest.requires?.services ?? {}),
    ...(manifest.provides?.services ?? []).map((service) => service.name),
  ]);
  const inject = { page: [] as string[], host: [] as string[] };
  for (const [side, sideRecording] of recordedSides(recording)) {
    const uses = [...new Set(sideRecording.uses)].toSorted();
    for (const name of uses.filter((each) => !allowed.has(each))) {
      problems.push(`${side} 一侧 use 了 ${name}，要先写进 requires.services`);
    }
    inject[side] = uses;
  }
  return inject;
}

const EMPTY_SIDE: SideRecording = {
  components: [],
  cardTypes: [],
  services: [],
  extensions: {},
  uses: [],
};

function mergeRegistrations(
  manifest: SourceManifest,
  recording: ProductInputs['recording'],
  problems: Problems,
): Registrations {
  const contributes = manifest.contributes ?? {};
  const page = recording.sides.page ?? EMPTY_SIDE;
  return {
    components: mergeByKey({
      what: '组件',
      declared: contributes.components ?? [],
      recorded: page.components,
      keyOf: (component) => component.type,
      problems,
    }),
    cardTypes: mergeByKey({
      what: '卡片种类',
      declared: contributes.cardTypes ?? [],
      recorded: page.cardTypes.map((cardType) => cardTypeEntrySchema.parse(cardType)),
      keyOf: (cardType) => cardType.id,
      problems,
    }),
    services: mergeServices(manifest, recording, problems),
    extensionPoints: mergeExtensionPoints(manifest, recording, problems),
    extensions: mergeExtensions(manifest, recording, problems),
    commands: contributes.commands ?? [],
    themes: contributes.themes ?? [],
    settingsTabs: contributes.settingsTabs ?? [],
  };
}

/** 两侧各要第几级插件接口：有前端部分要 `page`，有后台部分或 `shared.js`（在 host 上注册时就跑）要 `host`。 */
function pluginApiOf(parts: readonly PluginPart[]): ProductManifest['pluginApi'] {
  const usesHost = parts.includes('host') || parts.includes('shared');
  return {
    ...(parts.includes('page') ? { page: PLUGIN_API_LEVELS.page.level } : {}),
    ...(usesHost ? { host: PLUGIN_API_LEVELS.host.level } : {}),
  };
}

// 往设置挂的页（需求 0270）：谁能挂在哪源清单的 schema 已经核过；这里核内容是自己登记的组件、挂到别人名下的是设置的页。设置
// 开放了哪几页归设置，在它注册时核
function checkSettingsTabs(
  manifest: SourceManifest,
  registrations: Registrations,
  inputs: ProductInputs,
): Problems {
  const components = new Set(registrations.components.map(({ type }) => type));
  const isSettingsPage = (pageId: string): boolean =>
    pluginIdOfService(pageId) === inputs.settingsPagesPoint.ownerId;
  const problems = settingsContributionProblems(
    manifest,
    registrations.settingsTabs,
    isSettingsPage,
  ).map(({ tabId, message }) => `设置条目 ${tabId}：${message}`);
  for (const tab of registrations.settingsTabs.filter(({ content }) => !components.has(content))) {
    problems.push(`设置条目 ${tab.id}：内容 ${tab.content} 没有登记成组件`);
  }
  return problems;
}

// 挂了页的自动要设置的口子：装的时候核版本，作者不用自己写
function requiresOf(
  manifest: SourceManifest,
  registrations: Registrations,
  point: SettingsPagesPoint,
): SourceManifest['requires'] {
  const isSettingsSelf = manifest.id === point.ownerId;
  if (registrations.settingsTabs.length === 0 || isSettingsSelf) {
    return manifest.requires;
  }
  const extensionPoints = { ...manifest.requires?.extensionPoints, [point.name]: point.version };
  return { ...manifest.requires, extensionPoints };
}

/** 从源清单、入口、构建结果和记下的登记合成产物清单里不随发布变的部分。 */
export function productCoreOf(inputs: ProductInputs): ProductCoreResult {
  const source = checkSourceManifest(inputs.rawManifest);
  if (!source.ok) {
    return source;
  }
  const { manifest } = source;
  const parts = partsOf(inputs.entries, inputs.hasStyle);
  const problems = checkDeclarations(manifest, parts);
  const registrations = mergeRegistrations(manifest, inputs.recording, problems);
  problems.push(...checkSettingsTabs(manifest, registrations, inputs));
  const inject = checkUses(manifest, inputs.recording, problems);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    manifest: {
      ...manifest,
      requires: requiresOf(manifest, registrations, inputs.settingsPagesPoint),
      pluginApi: pluginApiOf(parts),
      parts,
      registrations,
      activation: activationOf(manifest, registrations),
      inject,
      imports: inputs.imports,
      hasNative: false,
      formats: {},
    },
  };
}
