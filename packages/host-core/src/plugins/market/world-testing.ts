// 核对、确认卡的单测共用（需求 0254）：照两个 demo 的样子拼「换上以后的样子」里的插件，产物清单都过 schema
import {
  productManifestSchema,
  type PluginKind,
  type ProductManifest,
} from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { z } from 'zod';
import { worldPluginOf, type WorldPlugin } from './install-checks.ts';

export const SERVICE = 'openatelier.demo-service';
export const CARD = 'openatelier.demo-card';
export const ECHO = `${SERVICE}/echo`;
export const SECRET = `${SERVICE}/secret`;
export const GREETERS = `${SERVICE}/greeters`;
const EVERYONE: PluginKind[] = ['system', 'official', 'personal'];

/** 提供的一个服务，契约描述带服务级 `allow` 和方法（风险）。 */
export function providedService(
  name: string,
  version: string,
  options: {
    readonly allow?: readonly PluginKind[];
    readonly methods?: Readonly<Record<string, { readonly risk: string }>>;
  } = {},
) {
  const allow = [...(options.allow ?? EVERYONE)];
  const methods = options.methods ?? {};
  return {
    name,
    version,
    side: 'host',
    title: name,
    contract: { name, version, allow, methods, topics: {} },
  };
}

/** 测试用的产物清单：`overrides` 盖在 protocol 那份测试清单上，`registrations` 只盖写到的那几项。 */
export function manifestOf(
  overrides: Readonly<Record<string, unknown>> & {
    readonly registrations?: Readonly<Record<string, unknown>>;
  },
): ProductManifest {
  const base = productManifestSchema.parse(testProductManifestOf());
  return productManifestSchema.parse(
    testProductManifestOf({
      categories: [],
      ...overrides,
      registrations: { ...base.registrations, ...overrides.registrations },
    }),
  );
}

/**
 * 演示服务：提供回声（这个版本）和只给系统插件的「密钥」、开「回声的说法」口子（风险中）、自己插 plain。
 */
export function demoService(
  options: {
    readonly echo?: string;
    readonly allow?: readonly PluginKind[];
    /** 回声服务 echo 方法的风险（系统插件改版时可能变）。 */
    readonly echoRisk?: string;
  } = {},
): WorldPlugin {
  return worldPluginOf(
    manifestOf({
      id: SERVICE,
      kind: 'system',
      name: { 'zh-CN': '演示服务', en: 'Demo service' },
      registrations: {
        services: [
          providedService(ECHO, options.echo ?? '1.1', {
            methods: { echo: { risk: options.echoRisk ?? 'read' } },
          }),
          providedService(SECRET, '1.0', { allow: ['system'] }),
        ],
        extensionPoints: [
          {
            name: GREETERS,
            version: '1.0',
            side: 'host',
            cardinality: 'multiple',
            role: 'provider',
            allow: options.allow ?? EVERYONE,
            takeover: 'declared',
            title: { 'zh-CN': '回声的说法', en: 'Echo greeters' },
            risk: 'mid',
            entry: z.toJSONSchema(z.looseObject({ id: z.string(), title: z.string() })),
          },
        ],
        extensions: { [GREETERS]: [{ id: 'plain', title: '直接说' }] },
      },
    }),
    'system',
  );
}

/** 一个插件：要回声 1.1、要插「回声的说法」，插一条 `entry`；`overrides` 盖在它的产物清单上。 */
export function contributor(
  id: string,
  kind: PluginKind,
  options: {
    readonly entry?: Readonly<Record<string, unknown>>;
    readonly services?: Readonly<Record<string, unknown>>;
    readonly overrides?: Readonly<Record<string, unknown>>;
  } = {},
): WorldPlugin {
  return worldPluginOf(
    manifestOf({
      id,
      requires: {
        services: options.services ?? { [ECHO]: '1.1' },
        extensionPoints: { [GREETERS]: '1.0' },
      },
      ...options.overrides,
      registrations: {
        extensions: { [GREETERS]: [options.entry ?? { id: 'loud', title: '大声说' }] },
      },
    }),
    kind,
  );
}
