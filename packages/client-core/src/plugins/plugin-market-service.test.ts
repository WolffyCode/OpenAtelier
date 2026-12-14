import { testConfirmCard, testMarketPlugin, testPluginList } from '@openatelier/protocol/testing';
import { describe, expect, test, vi } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT, TEST_HOST_ID } from '../hosts/testing.ts';
import { PluginMarketService } from './plugin-market-service.ts';

const LIST = 'openatelier.shell/plugins.list';
const CARDS = 'openatelier.shell/plugins.confirmCards';
const LOCAL_ENDPOINT = { ...TEST_ENDPOINT, address: 'ws://local.test/ws', isLocal: true };
const SERVICE = testMarketPlugin({ id: 'openatelier.test-echo', kind: 'system' });
const CARD = testMarketPlugin({ id: 'openatelier.test-echo-card' });

function setup(gesture = { isUserGesture: () => true }) {
  const testHosts = createTestHosts({ endpoint: LOCAL_ENDPOINT });
  const market = new PluginMarketService(testHosts.root, gesture);
  return { ...testHosts, market };
}

async function connected(gesture?: { isUserGesture: () => boolean }) {
  const context = setup(gesture);
  context.peer.accept();
  await settle();
  return context;
}

describe('跟着本机 host 的插件列表和确认卡（需求 0257）', () => {
  test('连上以后订 list 和 confirmCards：开场整份；增量按 id 换、去掉撤掉的、新的接在后面，提示整个换', async () => {
    const { market, peer } = await connected();
    const listener = vi.fn<() => void>();
    market.subscribe(listener);
    expect(market.current()).toEqual({ hostId: TEST_HOST_ID, list: undefined, cards: [] });

    peer.open(LIST, { data: testPluginList({ plugins: [SERVICE, CARD] }), epoch: 'b', seq: 0 });
    const updated = { ...CARD, hasUpdate: true };
    const added = testMarketPlugin({ id: 'tester.greeter-new', kind: 'personal' });
    const notice = { id: 'n1', problem: { code: 'removed', at: '2026-12-11T08:00:00.000Z' } };
    peer.event(LIST, {
      epoch: 'b',
      prevSeq: 0,
      seq: 1,
      data: { changed: [updated, added], removed: [SERVICE.id], notices: [notice] },
    });

    const list = market.current().list;
    expect(list?.plugins).toEqual([updated, added]);
    expect(list?.notices).toEqual([notice]);
    expect(listener).toHaveBeenCalled();
  });

  test('确认卡：开场整份，变了的换掉，撤掉的去掉', async () => {
    const { market, peer } = await connected();
    const first = testConfirmCard({ id: 'c1' });
    const second = testConfirmCard({ id: 'c2' });
    peer.open(CARDS, { data: [first, second], epoch: 'b', seq: 0 });
    const changed = { ...first, canTrashData: true };
    peer.event(CARDS, {
      epoch: 'b',
      prevSeq: 0,
      seq: 1,
      data: { changed: [changed], removed: [second.id] },
    });

    expect(market.current().cards).toEqual([changed]);
  });

  test('方法发给 hostId 那台 host；还没连上时 UNAVAILABLE', async () => {
    const { market, peer } = setup();
    await expect(market.call('check', { hostId: TEST_HOST_ID })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });

    peer.accept();
    await settle();
    const reading = market.call('readLog', { hostId: TEST_HOST_ID, id: CARD.id });
    await settle();
    expect(
      peer.reply('openatelier.shell/plugins.readLog', {
        output: { lines: [], isTruncated: false },
      }).input,
    ).toEqual({ id: CARD.id });
    await expect(reading).resolves.toEqual({ lines: [], isTruncated: false });
  });

  test('要亲手点的方法不在点击、按键里不发：回 PERMISSION_DENIED，host 收不到；不要的照发', async () => {
    const { market, peer } = await connected({ isUserGesture: () => false });

    await expect(
      market.call('install', { hostId: TEST_HOST_ID, ids: [CARD.id] }),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const checking = market.call('check', { hostId: TEST_HOST_ID });
    await settle();

    expect(peer.requests('openatelier.shell/plugins.install')).toEqual([]);
    peer.reply('openatelier.shell/plugins.check', { output: {} });
    await expect(checking).resolves.toEqual({});
  });
});

describe('设置里确认换界面系统插件（需求 0269）', () => {
  const SETTINGS_ID = 'openatelier.settings';
  const CONFIRM = 'openatelier.shell/plugins.confirm';

  // 一张卡：换设置（界面系统插件）和一个回声卡
  async function withCard() {
    const context = await connected();
    const [plain] = testConfirmCard().items;
    if (plain === undefined) {
      throw new Error('测试卡里应该有一项');
    }
    const settingsItem = {
      ...plain,
      change: 'rollback',
      plugin: {
        ...plain.plugin,
        id: SETTINGS_ID,
        kind: 'system' as const,
        role: 'settings' as const,
      },
    };
    const card = testConfirmCard({ id: 'c1', items: [settingsItem, plain] });
    context.peer.open(CARDS, { data: [card], epoch: 'b', seq: 0 });
    return { ...context, plainId: plain.plugin.id };
  }

  test('经设置确认：发出去之前就记下卡上勾着的界面系统插件，别的不记', async () => {
    const { market, peer, plainId } = await withCard();
    const confirming = market.call(
      'confirm',
      { hostId: TEST_HOST_ID, cardId: 'c1', unchecked: [] },
      { shouldReloadUiHere: true },
    );
    expect(market.isUiChangeConfirmedHere(SETTINGS_ID)).toBe(true);
    expect(market.isUiChangeConfirmedHere(plainId)).toBe(false);
    await settle();
    peer.reply(CONFIRM, { output: {} });
    await confirming;
    expect(market.isUiChangeConfirmedHere(SETTINGS_ID)).toBe(true);
  });

  test('勾掉的、安全模式页（内核自己）确认的不记；host 回错就撤掉记下的', async () => {
    const { market, peer } = await withCard();
    void market.call(
      'confirm',
      { hostId: TEST_HOST_ID, cardId: 'c1', unchecked: [SETTINGS_ID] },
      { shouldReloadUiHere: true },
    );
    void market.call('confirm', { hostId: TEST_HOST_ID, cardId: 'c1', unchecked: [] });
    expect(market.isUiChangeConfirmedHere(SETTINGS_ID)).toBe(false);
    await settle();
    peer.reply(CONFIRM, { output: {} });
    peer.reply(CONFIRM, { output: {} });

    const failing = market.call(
      'confirm',
      { hostId: TEST_HOST_ID, cardId: 'c1', unchecked: [] },
      { shouldReloadUiHere: true },
    );
    await settle();
    peer.reply(CONFIRM, { error: { code: 'INTERNAL', message: '没换成' } });
    await expect(failing).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(market.isUiChangeConfirmedHere(SETTINGS_ID)).toBe(false);
  });
});
