// 扩展点登记表（需求 0252 A9、A10）：按种类排、同位置后来者是挑中的、拒的只报一次、每次登记重核、只叫醒那一条的贡献方。
// 条目能不能登记的每种拒法见 plugin-rules.test.ts
import type { PluginId } from '@openatelier/protocol';
import { Context } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  ExtensionRegistry,
  mountExtensions,
  type ExtensionPlugin,
  type ExtensionRejection,
} from './extension-registry.ts';
import type { PluginContextBase } from './plugin-context.ts';
import type { RulePlugin } from './plugin-rules.ts';

const GREETERS = 'openatelier.demo-service/greeters';

function greet(text: string): string {
  return `悄悄：${text}`;
}

const WANTS_GREETERS = { extensionPoints: { [GREETERS]: '1.0' } };

type Entries = ExtensionPlugin['registrations']['extensions'];

function plugin(id: PluginId, kind: RulePlugin['kind'], extensions: Entries = {}): ExtensionPlugin {
  return {
    id,
    kind,
    requires: WANTS_GREETERS,
    registrations: { extensionPoints: [], extensions },
  };
}

// 演示服务开口子，自己占着 plain
const owner: ExtensionPlugin = {
  id: 'openatelier.demo-service',
  kind: 'system',
  registrations: {
    extensionPoints: [
      {
        name: GREETERS,
        version: '1.2',
        side: 'host',
        cardinality: 'multiple',
        role: 'provider',
        allow: ['system', 'official', 'personal'],
        takeover: 'declared',
        entry: z.toJSONSchema(z.object({ id: z.string() })),
      },
    ],
    extensions: { [GREETERS]: [{ id: 'plain' }] },
  },
};

function setUp() {
  const rejections: ExtensionRejection[] = [];
  const activated: PluginId[] = [];
  const registry = new ExtensionRegistry({
    side: 'host',
    activatePlugin: (id) => {
      activated.push(id);
      return Promise.resolve();
    },
    activatePoint: () => Promise.resolve(),
    onRejected: (rejection) => rejections.push(rejection),
  });
  return { registry, rejections, activated };
}

function isPluginExtensions(value: unknown): value is PluginContextBase['extensions'] {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'contribute') === 'function'
  );
}

function idsAndOwners(registry: ExtensionRegistry, reader: RulePlugin = owner) {
  return registry
    .reader(reader, GREETERS)
    .items()
    .map(({ entry, owner: by }) => `${String(Reflect.get(Object(entry), 'id'))}@${by}`);
}

describe('登记和挑选', () => {
  test('同一位置有几条时挑排在后面的；种类按系统 → 官方 → 个人排，跟登记先后无关', () => {
    const { registry } = setUp();
    registry.register(plugin('tester.mine', 'personal', { [GREETERS]: [{ id: 'mine' }] }));
    registry.register(
      plugin('openatelier.better', 'official', {
        [GREETERS]: [{ id: 'plain', takes: 'openatelier.demo-service' }],
      }),
    );
    registry.register(owner);
    expect(idsAndOwners(registry)).toEqual(['plain@openatelier.better', 'mine@tester.mine']);
  });

  test('被拒的条目不进表，同一条拒法只报一次；口子的主人撤掉再回来时重核，又占着就再报', () => {
    const { registry, rejections } = setUp();
    registry.register(owner);
    const taker = plugin('tester.taker', 'personal', { [GREETERS]: [{ id: 'plain' }] });
    registry.register(taker);
    registry.register(plugin('tester.other', 'personal'));
    expect(idsAndOwners(registry)).toEqual(['plain@openatelier.demo-service']);
    expect(rejections).toEqual([
      {
        plugin: 'tester.taker',
        point: GREETERS,
        entry: 'plain',
        rejection: { reason: 'taken', by: 'openatelier.demo-service' },
      },
    ]);

    registry.unregister(owner.id);
    expect(registry.reader(taker, GREETERS).items()).toEqual([]);
    registry.register(owner);
    expect(rejections).toHaveLength(2);
  });

  test('个人插件先写 takes 顶替了内置的那条，后来不写 takes 的个人插件照样被拒：跟登记先后无关', () => {
    const { registry, rejections } = setUp();
    registry.register(owner);
    registry.register(
      plugin('tester.takes', 'personal', {
        [GREETERS]: [{ id: 'plain', takes: 'openatelier.demo-service' }],
      }),
    );
    registry.register(plugin('tester.plain', 'personal', { [GREETERS]: [{ id: 'plain' }] }));
    expect(idsAndOwners(registry)).toEqual(['plain@tester.takes']);
    expect(rejections).toEqual([
      {
        plugin: 'tester.plain',
        point: GREETERS,
        entry: 'plain',
        rejection: { reason: 'taken', by: 'openatelier.demo-service' },
      },
    ]);
  });

  test('一批登记完再核：顶替方排在被顶替的前面登记，也不报中间那半截的假拒法', () => {
    const { registry, rejections } = setUp();

    registry.batch(() => {
      registry.register(
        plugin('tester.takes', 'personal', {
          [GREETERS]: [{ id: 'plain', takes: 'openatelier.demo-service' }],
        }),
      );
      registry.register(owner);
    });

    expect(idsAndOwners(registry)).toEqual(['plain@tester.takes']);
    expect(rejections).toEqual([]);
    expect(registry.rejections()).toEqual([]);
  });

  test('换登记的顺序结果一样：登记着的条目、还拒着的都一样（不用 batch 一个个登记也是）', () => {
    const takes = plugin('tester.takes', 'personal', {
      [GREETERS]: [{ id: 'plain', takes: 'openatelier.demo-service' }],
    });
    const plain = plugin('tester.plain', 'personal', { [GREETERS]: [{ id: 'plain' }] });
    const orders = [
      [owner, takes, plain],
      [owner, plain, takes],
      [takes, owner, plain],
      [takes, plain, owner],
      [plain, owner, takes],
      [plain, takes, owner],
    ];
    const outcomes = orders.map((order) => {
      const { registry } = setUp();
      for (const each of order) {
        registry.register(each);
      }
      return { items: idsAndOwners(registry), rejections: registry.rejections() };
    });

    for (const outcome of outcomes) {
      expect(outcome).toEqual({
        items: ['plain@tester.takes'],
        rejections: [
          {
            plugin: 'tester.plain',
            point: GREETERS,
            entry: 'plain',
            rejection: { reason: 'taken', by: 'openatelier.demo-service' },
          },
        ],
      });
    }
  });

  test('rejections() 是现在还拒着的：占位的撤掉以后不再列着', () => {
    const { registry } = setUp();
    registry.register(owner);
    registry.register(plugin('tester.plain', 'personal', { [GREETERS]: [{ id: 'plain' }] }));
    expect(registry.rejections()).toEqual([
      {
        plugin: 'tester.plain',
        point: GREETERS,
        entry: 'plain',
        rejection: { reason: 'taken', by: 'openatelier.demo-service' },
      },
    ]);

    registry.unregister(owner.id);

    expect(registry.rejections()).toEqual([]);
  });

  test('官方插件顶替了系统插件的那条：个人插件写 takes 写的是生效的官方插件，照常顶替', () => {
    const { registry, rejections } = setUp();
    registry.register(owner);
    registry.register(
      plugin('openatelier.better-plain', 'official', {
        [GREETERS]: [{ id: 'plain', takes: 'openatelier.demo-service' }],
      }),
    );
    registry.register(
      plugin('tester.takes', 'personal', {
        [GREETERS]: [{ id: 'plain', takes: 'openatelier.better-plain' }],
      }),
    );
    expect(idsAndOwners(registry)).toEqual(['plain@tester.takes']);
    expect(rejections).toEqual([]);
  });

  test('读没声明的口子当场抛；插清单里没写的条目报 undeclared 再抛', () => {
    const { registry, rejections } = setUp();
    registry.register(owner);
    const stranger: RulePlugin = { id: 'tester.stranger', kind: 'personal' };
    expect(() => registry.reader(stranger, GREETERS)).toThrow('没有声明要用口子');
    expect(() => registry.contribute(owner, GREETERS, { id: 'whisper' })).toThrow(
      '不在它清单的 contributes.extensions 里',
    );
    expect(rejections).toEqual([
      {
        plugin: owner.id,
        point: GREETERS,
        entry: 'whisper',
        rejection: { reason: 'undeclared' },
      },
    ]);
  });
});

describe('运行时部分', () => {
  test('load 只叫醒这一条的贡献方，回静态字段加运行时部分；交过的有 isLoaded，撤掉贡献方连运行时部分一起撤', async () => {
    const { registry, activated } = setUp();
    const mine = plugin('tester.mine', 'personal', { [GREETERS]: [{ id: 'mine' }] });
    registry.register(owner);
    registry.register(mine);
    const reader = registry.reader(owner, GREETERS);
    const changes = vi.fn<() => void>();
    reader.subscribe(changes);

    await expect(reader.load('mine')).resolves.toBeUndefined();
    expect(activated).toEqual(['tester.mine']);
    const runtime = { id: 'mine', greet };
    registry.contribute(mine, GREETERS, runtime);
    await expect(reader.load('mine')).resolves.toEqual({ id: 'mine', greet });
    expect(activated).toEqual(['tester.mine']);
    expect(
      reader.items().find(({ entry }) => Reflect.get(Object(entry), 'id') === 'mine'),
    ).toMatchObject({
      isLoaded: true,
    });
    expect(changes).toHaveBeenCalled();

    registry.unregister(mine.id);
    await expect(reader.load('mine')).resolves.toBeUndefined();
  });
});

describe('ctx.extensions', () => {
  const roots: Context[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => root.fiber.dispose()));
  });

  test('交的运行时部分记在调用方的 fiber 上，插件停了自动撤；插件不在了再用就抛', async () => {
    const root = new Context();
    roots.push(root);
    const { registry } = setUp();
    const mine = plugin('tester.mine', 'personal', { [GREETERS]: [{ id: 'mine' }] });
    registry.register(owner);
    registry.register(mine);
    let current: RulePlugin | undefined = mine;
    const scope = root.isolate('extensions');
    const extensions = mountExtensions(scope, registry, () => current);
    const started = scope.plugin({
      name: mine.id,
      apply(ctx: Context) {
        const own: unknown = Reflect.get(ctx, 'extensions');
        if (!isPluginExtensions(own)) {
          throw new Error('插件的上下文上没有 ctx.extensions');
        }
        own.contribute(GREETERS, { id: 'mine' });
      },
    });
    await started;
    const reader = registry.reader(owner, GREETERS);
    expect(reader.items().find(({ owner: by }) => by === mine.id)?.isLoaded).toBe(true);

    await started.ctx.fiber.dispose();
    expect(reader.items().find(({ owner: by }) => by === mine.id)?.isLoaded).toBe(false);
    current = undefined;
    expect(() => extensions.read(GREETERS)).toThrow('这个插件已经不在了');
  });
});
