import { createHash } from 'node:crypto';
import {
  CONFIRM_RISKS,
  confirmRiskOf,
  KERNEL_CONTRACTS,
  pluginIdOfService,
  STARTUP_FINISHED_CONDITION,
  SCHEDULE_CONDITION_PREFIX,
  type AppChange,
  type CapabilityLine,
  type ConfirmCard,
  type ConfirmRisk,
  type DisplayText,
  type ImportComparison,
  type PluginId,
  type ProductManifest,
  type ServiceRequirement,
  type UiRole,
} from '@openatelier/protocol';
import type { InstallProblem, WorldPlugin } from './install-checks.ts';

/** 一行能力和它的来历（见 `keyedLinesOf`）。 */
interface KeyedLine {
  readonly key: string;
  readonly line: CapabilityLine;
}

/** 一张卡上一个插件为什么在：你点的、它要的系统插件、跟它一起改过的（默认勾上、可以勾掉）。 */
type CardReason = 'asked' | 'required' | 'changedTogether';

/** 一张卡上一个插件要做的事。 */
type CardChange =
  'install' | 'update' | 'reinstall' | 'import' | 'rollback' | 'uninstall' | 'restore-bundled';

/** 现在用的那一版：比能力多了哪些、格式变没变要它。 */
interface CurrentVersion {
  readonly manifest: ProductManifest;
  /** 装它时你确认过的能力指纹（`installed.json`）。 */
  readonly confirmedCapabilities: string;
}

/** 卡上的一个插件。 */
export interface CardItemInput {
  readonly reason: CardReason;
  readonly change: CardChange;
  /** 换上的那一版；卸载时是现在用的那一版。 */
  readonly plugin: WorldPlugin;
  readonly current?: CurrentVersion;
  /** 现在用的到要换上的之间的变更记录。 */
  readonly changes: readonly AppChange[];
  /** 本地导入的：跟已有的比出来的结果、导入的是哪个包（需求 0256 出入第 1 条）。 */
  readonly imported?: { readonly comparison: ImportComparison; readonly path: string };
}

/** 拼一张卡要的。 */
interface CardInput {
  readonly id: string;
  readonly operationId: string;
  readonly items: readonly CardItemInput[];
  /** 换上以后的样子：能力行查提供方的标题、风险，顶替查被顶替的名字。 */
  readonly world: readonly WorldPlugin[];
  readonly breaks: readonly WorldPlugin[];
  readonly problems: readonly InstallProblem[];
  /** 卸载卡才有「同时把它的设置和数据移到废纸篓」。 */
  readonly canTrashData: boolean;
}

const RISK_ORDER: readonly ConfirmRisk[] = [...CONFIRM_RISKS].toReversed();

function bilingual(text: DisplayText): { readonly 'zh-CN': string; readonly en: string } {
  return typeof text === 'string' ? { 'zh-CN': text, en: text } : text;
}

function highestRisk(risks: readonly ConfirmRisk[]): ConfirmRisk {
  return RISK_ORDER.find((risk) => risks.includes(risk)) ?? 'low';
}

// 要用的服务（第 5.6 节第 ① 处）：文字、风险取提供方清单里这个服务的标题和方法风险，内核的取内核契约；`via` 写它要的版本，
// 要的版本升了就算多出来的能力
function serviceLine(
  world: readonly WorldPlugin[],
  [service, requirement]: readonly [string, ServiceRequirement],
): KeyedLine | undefined {
  const via = `${service} ${typeof requirement === 'string' ? requirement : requirement.version}`;
  const key = `service:${via}`;
  const kernel = KERNEL_CONTRACTS.get(service);
  if (kernel !== undefined) {
    const risks = Object.values(kernel.methods).map(({ risk }) => confirmRiskOf(risk));
    return { key, line: { text: kernel.title, risk: highestRisk(risks), via } };
  }
  for (const { manifest } of world) {
    const found = manifest.registrations.services.find(({ name }) => name === service);
    if (found !== undefined) {
      const risks = Object.values(found.contract.methods).map(({ risk }) => confirmRiskOf(risk));
      return { key, line: { text: found.title, risk: highestRisk(risks), via } };
    }
  }
  return undefined;
}

function pointTitleOf(world: readonly WorldPlugin[], name: string) {
  for (const { manifest } of world) {
    const spec = manifest.registrations.extensionPoints.find((point) => point.name === name);
    if (spec !== undefined) {
      return spec;
    }
  }
  return undefined;
}

function nameOf(world: readonly WorldPlugin[], id: PluginId): DisplayText {
  return world.find((plugin) => plugin.id === id)?.manifest.name ?? id;
}

// 插了风险在中以上的口子：「往 <口子的标题> 里插了东西」
function pointLine(world: readonly WorldPlugin[], pointName: string): KeyedLine | undefined {
  const spec = pointTitleOf(world, pointName);
  const risk = spec?.risk;
  if (risk !== 'mid' && risk !== 'high') {
    return undefined;
  }
  const title = bilingual(spec?.title ?? pointName);
  return {
    key: `point:${pointName}`,
    line: {
      text: { 'zh-CN': `往「${title['zh-CN']}」里插了东西`, en: `Adds to "${title.en}"` },
      risk,
    },
  };
}

// 顶替内置的：「会顶替内置的 <名字>」，高风险
function takesLine(world: readonly WorldPlugin[], takes: PluginId): KeyedLine {
  const taken = bilingual(nameOf(world, takes));
  return {
    key: `takes:${takes}`,
    line: {
      text: { 'zh-CN': `会顶替内置的 ${taken['zh-CN']}`, en: `Replaces built-in ${taken.en}` },
      risk: 'high',
    },
  };
}

// 「另外几行」只做骨架用得到的三种（出入第 3 条）：插了风险中以上的口子、顶替内置的、一开就跑或定时跑
function extensionLines(manifest: ProductManifest, world: readonly WorldPlugin[]): KeyedLine[] {
  return Object.entries(manifest.registrations.extensions).flatMap(([pointName, entries]) => {
    const takes = entries
      .map((entry) => entry.takes)
      .filter((taken) => taken !== undefined)
      .map((taken) => takesLine(world, taken));
    const line = pointLine(world, pointName);
    return line === undefined ? takes : [line, ...takes];
  });
}

function activationLines(manifest: ProductManifest): KeyedLine[] {
  const conditions = manifest.activation;
  const lines: KeyedLine[] = [];
  if (conditions.includes(STARTUP_FINISHED_CONDITION)) {
    lines.push({
      key: `activation:${STARTUP_FINISHED_CONDITION}`,
      line: {
        text: {
          'zh-CN': '软件一开就在后台跑',
          en: 'Runs in the background as soon as the app opens',
        },
        risk: 'mid',
      },
    });
  }
  for (const condition of conditions.filter((item) => item.startsWith(SCHEDULE_CONDITION_PREFIX))) {
    const seconds = condition.slice(SCHEDULE_CONDITION_PREFIX.length);
    lines.push({
      key: `activation:${condition}`,
      line: {
        text: {
          'zh-CN': `每 ${seconds} 秒在后台跑一次`,
          en: `Runs in the background every ${seconds} seconds`,
        },
        risk: 'mid',
      },
    });
  }
  return lines;
}

/** 能力行按风险从高到低排（设计第 5.6 节）：总清单里的、确认卡上的都按它。 */
export function byRisk<Line extends { readonly risk: ConfirmRisk }>(
  lines: readonly Line[],
): Line[] {
  return lines.toSorted(
    (first, second) => RISK_ORDER.indexOf(first.risk) - RISK_ORDER.indexOf(second.risk),
  );
}

// 能力行连同它的来历：`key` 只由插件自己决定的部分组成（要的服务和版本、自己写的能力、口子名、顶替谁、触发条件），
// 提供方的标题、风险只进显示的那一行。确认过没有按 key 比，提供方改了标题、风险不算多了能力（需求 0262）
function keyedLinesOf(manifest: ProductManifest, world: readonly WorldPlugin[]): KeyedLine[] {
  const services = Object.entries(manifest.requires?.services ?? {})
    .filter(([service]) => pluginIdOfService(service) !== manifest.id)
    .map((requirement) => serviceLine(world, requirement))
    .filter((keyed) => keyed !== undefined);
  const own = (manifest.capabilities ?? []).map((line) => ({
    key: `own:${JSON.stringify(line)}`,
    line,
  }));
  return [...services, ...own, ...extensionLines(manifest, world), ...activationLines(manifest)];
}

/**
 * 一个插件的能力行（设计第 5.6 节）：要用的服务（自己名下的不算）、清单里自己写的能力、需求 0254 出入第 3 条的几行，按风险从高到低排。
 */
export function capabilityLinesOf(
  manifest: ProductManifest,
  world: readonly WorldPlugin[],
): CapabilityLine[] {
  return byRisk(keyedLinesOf(manifest, world).map(({ line }) => line));
}

/** 能力的指纹：记进 `installed.json` 的「确认过的能力」，下次比多了没有。只算插件自己决定的部分（见 `keyedLinesOf`）。 */
export function capabilityFingerprintOf(
  manifest: ProductManifest,
  world: readonly WorldPlugin[],
): string {
  return fingerprintOfKeys(keyedLinesOf(manifest, world).map(({ key }) => key));
}

function fingerprintOfKeys(keys: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(keys.toSorted())).digest('hex');
}

// 跟现在用的那一版比，多出来的标 isNew。现在那一版的指纹跟确认过的一样，就认它那些都确认过；对不上全算新的
function markNew(
  manifest: ProductManifest,
  current: CurrentVersion | undefined,
  world: readonly WorldPlugin[],
): (CapabilityLine & { readonly isNew: boolean })[] {
  const currentKeys =
    current === undefined ? [] : keyedLinesOf(current.manifest, world).map(({ key }) => key);
  const isTrusted =
    current !== undefined && fingerprintOfKeys(currentKeys) === current.confirmedCapabilities;
  const confirmed = new Set(isTrusted ? currentKeys : []);
  const marked = keyedLinesOf(manifest, world).map(({ key, line }) => ({
    ...line,
    isNew: !confirmed.has(key),
  }));
  return byRisk(marked);
}

function trustOf(plugin: WorldPlugin): string[] {
  const { parts } = plugin.manifest;
  const trust: string[] = [];
  if (parts.includes('page')) {
    trust.push('page-code');
  }
  if (parts.includes('host') || parts.includes('shared')) {
    trust.push('host-code');
  }
  if (plugin.kind === 'personal') {
    trust.push('not-official');
  }
  return trust;
}

// 换上以后回到默认的东西：拿包里的 formats 跟在用的比（不做兼容，格式变了就当没有）
function resetsOf(
  next: ProductManifest,
  current: ProductManifest | undefined,
): { what: string; component?: string }[] {
  if (current === undefined) {
    return [];
  }
  const resets: { what: string; component?: string }[] = [];
  for (const what of ['config', 'state'] as const) {
    if (next.formats[what] !== current.formats[what]) {
      resets.push({ what });
    }
  }
  const components = new Set([
    ...Object.keys(next.formats.content ?? {}),
    ...Object.keys(current.formats.content ?? {}),
  ]);
  for (const component of components) {
    if (next.formats.content?.[component] !== current.formats.content?.[component]) {
      resets.push({ what: 'content', component });
    }
  }
  return resets;
}

// 界面系统插件担的角色（需求 0269）：换它要重新载入界面，页面按它在卡上写明。只有系统插件能担
function roleOf({ kind, manifest }: WorldPlugin): { readonly role?: UiRole } {
  return kind === 'system' && manifest.uiRole !== undefined ? { role: manifest.uiRole } : {};
}

function cardItemOf(item: CardItemInput, world: readonly WorldPlugin[]) {
  const { plugin, current, change } = item;
  const { manifest } = plugin;
  const isUninstall = change === 'uninstall';
  return {
    reason: item.reason,
    change,
    plugin: {
      id: plugin.id,
      name: manifest.name,
      kind: plugin.kind,
      version: manifest.version,
      parts: manifest.parts,
      ...roleOf(plugin),
    },
    ...(current === undefined ? {} : { current: current.manifest.version }),
    trust: isUninstall ? [] : trustOf(plugin),
    capabilities: isUninstall ? [] : markNew(manifest, current, world),
    changes: [...item.changes],
    resets: isUninstall ? [] : resetsOf(manifest, current?.manifest),
    ...(isUninstall || manifest.interrupts === undefined
      ? {}
      : { interrupts: manifest.interrupts }),
    ...(item.imported === undefined ? {} : { imported: { ...item.imported } }),
  };
}

/**
 * 拼一张确认卡（需求 0254 A12，设计第 14.5 节）：每个插件写清是什么、能做什么（跟在用的比多出来的标出来）、换上会重置和打断
 * 什么；换上以后会用不了的、装不上的原因（有就灰掉确认）。
 */
export function confirmCardOf(input: CardInput): ConfirmCard {
  return {
    id: input.id,
    operationId: input.operationId,
    items: input.items.map((item) => cardItemOf(item, input.world)),
    breaks: input.breaks.map(({ id, manifest }) => ({ id, name: manifest.name })),
    problems: [...input.problems],
    canTrashData: input.canTrashData,
  };
}
