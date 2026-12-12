import { describe, expect, test } from 'vitest';
import {
  capabilityFingerprintOf,
  capabilityLinesOf,
  confirmCardOf,
  type CardItemInput,
} from './confirm-cards.ts';
import { CARD, contributor, demoService, ECHO, GREETERS, SERVICE } from './world-testing.ts';

const CARD_V1 = contributor(CARD, 'official', {
  services: { [ECHO]: '1.0' },
  overrides: { version: '0.1.0-beta', parts: ['page'], requires: { services: { [ECHO]: '1.0' } } },
  entry: { id: 'loud', title: '大声说' },
});
const CARD_V2 = contributor(CARD, 'official', {
  overrides: {
    version: '0.2.0-beta',
    parts: ['page', 'host'],
    formats: { state: 2, content: { [`${CARD}/card`]: 1 } },
  },
});

function cardWith(items: readonly CardItemInput[], world = [demoService(), CARD_V2]) {
  return confirmCardOf({
    id: 'card-1',
    operationId: 'op-1',
    items,
    world,
    breaks: [],
    problems: [],
    canTrashData: false,
  });
}

describe('能力行（设计第 5.6 节，需求 0254 出入第 3 条）', () => {
  test('要用的服务取提供方的标题、方法里最高的风险，带「服务 版本」；插了风险中的口子写一行；按风险从高到低', () => {
    expect(capabilityLinesOf(CARD_V2.manifest, [demoService(), CARD_V2])).toEqual([
      {
        text: { 'zh-CN': '往「回声的说法」里插了东西', en: 'Adds to "Echo greeters"' },
        risk: 'mid',
      },
      { text: ECHO, risk: 'low', via: `${ECHO} 1.1` },
    ]);
  });

  test('顶替内置的写一行高风险；作者写的 startupFinished、schedule:<秒> 各写一行', () => {
    const greeter = contributor('tester.greeter', 'personal', {
      entry: { id: 'plain', title: '顶替', takes: SERVICE },
      overrides: { activation: ['startupFinished', 'schedule:60'] },
    });
    const lines = capabilityLinesOf(greeter.manifest, [demoService(), greeter]);
    expect(lines.map(({ text, risk }) => [text, risk])).toEqual([
      [{ 'zh-CN': '会顶替内置的 演示服务', en: 'Replaces built-in Demo service' }, 'high'],
      [{ 'zh-CN': '往「回声的说法」里插了东西', en: 'Adds to "Echo greeters"' }, 'mid'],
      [
        { 'zh-CN': '软件一开就在后台跑', en: 'Runs in the background as soon as the app opens' },
        'mid',
      ],
      [{ 'zh-CN': '每 60 秒在后台跑一次', en: 'Runs in the background every 60 seconds' }, 'mid'],
      [ECHO, 'low'],
    ]);
  });

  test('内核的服务取内核契约的标题、风险和版本', () => {
    const configUser = contributor('tester.config', 'personal', {
      services: { 'openatelier.shell/config': '1.0' },
      overrides: { requires: { services: { 'openatelier.shell/config': '1.0' } } },
    });
    expect(capabilityLinesOf(configUser.manifest, [configUser])).toContainEqual(
      expect.objectContaining({
        text: { 'zh-CN': '配置', en: 'Settings' },
        via: 'openatelier.shell/config 1.0',
      }),
    );
  });
});

describe('确认卡（需求 0254 A12，设计第 14.5 节）', () => {
  test('更新：只有多出来的能力标 isNew（现在那一版确认过）；信任说明按包里有没有代码写；格式变了的回到默认', () => {
    const world = [demoService(), CARD_V2];
    const confirmed = capabilityFingerprintOf(CARD_V1.manifest, world);
    const card = cardWith([
      {
        reason: 'asked',
        change: 'update',
        plugin: CARD_V2,
        current: { manifest: CARD_V1.manifest, confirmedCapabilities: confirmed },
        changes: [{ version: '0.2.0-beta', title: 'feat: 加后台部分', commit: 'abcd1234' }],
      },
    ]);
    const [item] = card.items;
    expect(item).toMatchObject({
      reason: 'asked',
      change: 'update',
      current: '0.1.0-beta',
      plugin: { id: CARD, version: '0.2.0-beta', kind: 'official', parts: ['page', 'host'] },
      trust: ['page-code', 'host-code'],
      changes: [{ version: '0.2.0-beta' }],
      resets: [{ what: 'state' }, { what: 'content', component: `${CARD}/card` }],
    });
    expect(item?.capabilities.map(({ isNew, via }) => [via ?? '口子', isNew])).toEqual([
      ['口子', false],
      [`${ECHO} 1.1`, true],
    ]);
  });

  test('提供方改了服务的方法风险：用它的插件更新时这一行不算新的（指纹只算插件自己决定的部分，需求 0262）', () => {
    const confirmed = capabilityFingerprintOf(CARD_V1.manifest, [demoService(), CARD_V1]);
    const patched = contributor(CARD, 'official', {
      services: { [ECHO]: '1.0' },
      overrides: {
        version: '0.1.1-beta',
        parts: ['page'],
        requires: { services: { [ECHO]: '1.0' } },
      },
      entry: { id: 'loud', title: '大声说' },
    });
    const world = [demoService({ echoRisk: 'destructive' }), patched];
    const card = cardWith(
      [
        {
          reason: 'asked',
          change: 'update',
          plugin: patched,
          current: { manifest: CARD_V1.manifest, confirmedCapabilities: confirmed },
          changes: [],
        },
      ],
      world,
    );
    const lines = card.items[0]?.capabilities ?? [];
    expect(lines.find(({ via }) => via === `${ECHO} 1.0`)).toMatchObject({ isNew: false });
    expect(lines.every(({ isNew }) => !isNew)).toBe(true);
  });

  test('确认过的指纹对不上（现在那一版的能力行变了）：全算新的', () => {
    const card = cardWith([
      {
        reason: 'asked',
        change: 'update',
        plugin: CARD_V2,
        current: { manifest: CARD_V1.manifest, confirmedCapabilities: '对不上' },
        changes: [],
      },
    ]);
    expect(card.items[0]?.capabilities.every(({ isNew }) => isNew)).toBe(true);
  });

  test('个人插件加「这不是官方插件」；卸载卡不写信任、能力、重置，带「同时移到废纸篓」这一勾', () => {
    const personal = contributor('tester.greeter', 'personal');
    expect(
      cardWith([{ reason: 'asked', change: 'install', plugin: personal, changes: [] }]).items[0]
        ?.trust,
    ).toEqual(['page-code', 'not-official']);
    const uninstall = confirmCardOf({
      id: 'card-2',
      operationId: 'op-2',
      items: [{ reason: 'asked', change: 'uninstall', plugin: CARD_V2, changes: [] }],
      world: [demoService()],
      breaks: [],
      problems: [],
      canTrashData: true,
    });
    expect(uninstall).toMatchObject({
      canTrashData: true,
      items: [{ change: 'uninstall', trust: [], capabilities: [], resets: [] }],
    });
  });

  test('会用不了的、装不上的原因原样带上', () => {
    const card = confirmCardOf({
      id: 'card-3',
      operationId: 'op-3',
      items: [{ reason: 'asked', change: 'rollback', plugin: demoService(), changes: [] }],
      world: [demoService(), CARD_V2],
      breaks: [CARD_V2],
      problems: [
        { id: SERVICE, problem: { code: 'service-missing', params: { service: GREETERS } } },
      ],
      canTrashData: false,
    });
    expect(card.breaks).toEqual([{ id: CARD, name: CARD_V2.manifest.name }]);
    expect(card.problems).toHaveLength(1);
  });
});
