import { describe, expect, test } from 'vitest';
import type { CanvasState } from '../models/canvas-state.ts';
import {
  boundGroupsOf,
  colorSlotOf,
  factoryRuleOf,
  groupCardOf,
  jumpFeaturesOf,
  ruleOf,
  rulesForChoice,
  rulesForDismissingAutoChange,
  rulesForSameCard,
  rulesWith,
  type JumpHolder,
  type JumpRuleChanges,
} from './jump-rules.ts';
import { setJumpRules } from './set-jump-rules.ts';
import {
  AGENT,
  cardId,
  canvasOf,
  factoryGroupOf,
  LINKS_OPENS,
  opensOf,
  tabId,
  tabNamed,
  TEXT,
  VIEWER,
  WEB,
} from './testing.ts';

const UNTOUCHED: JumpHolder = { id: tabId('links') };

/** 两张链接卡 links、other（各一个同名的链接页签），一张只接东西的 viewer，两张空着的目标卡 companion、agent。 */
const TWO_LINK_TABS = canvasOf([
  { name: 'links', col: 0 },
  { name: 'other', col: 10 },
  { name: 'viewer', col: 20, tabs: [{ name: 'viewer', component: VIEWER }] },
  { name: 'companion', col: 30, tabs: [{ name: 'c1', component: VIEWER }] },
  { name: 'agent', col: 40, tabs: [{ name: 'a1', component: VIEWER }] },
]);

function groupIn(state: CanvasState, tab: string, kind: string): string | undefined {
  const rule = ruleOf(tabNamed(state, tab), LINKS_OPENS, kind);
  return rule?.target === 'bound' ? rule.group : undefined;
}

function applied(state: CanvasState, changes: JumpRuleChanges): CanvasState {
  return setJumpRules(state, { rules: changes });
}

function feature(tab: string, kind: string) {
  return { tabId: tabId(tab), kind };
}

describe('取规则', () => {
  test('出厂默认的组 id 带上页签：没写组名的用场景 id，两个同类页签的出厂组不撞；没声明过的场景没有规则', () => {
    expect(factoryRuleOf(UNTOUCHED, LINKS_OPENS, TEXT)).toEqual({
      target: 'bound',
      group: 'tab_links#companion',
    });
    expect(factoryRuleOf(UNTOUCHED, LINKS_OPENS, AGENT)).toEqual({
      target: 'bound',
      group: `tab_links#${AGENT}`,
    });
    expect(factoryGroupOf('other', TEXT)).not.toBe(factoryGroupOf('links', TEXT));
    expect(factoryRuleOf(UNTOUCHED, { [WEB]: { target: 'new' } }, WEB)).toEqual({ target: 'new' });
    expect(factoryRuleOf(UNTOUCHED, LINKS_OPENS, 'openatelier.test/missing')).toBeUndefined();
    expect(factoryRuleOf(UNTOUCHED, LINKS_OPENS, 'constructor')).toBeUndefined();
  });

  test('页签自己改过的优先，没改过的用出厂默认', () => {
    const tab: JumpHolder = { ...UNTOUCHED, jump: { [WEB]: { target: 'new' } } };
    expect(ruleOf(tab, LINKS_OPENS, WEB)).toEqual({ target: 'new' });
    expect(ruleOf(tab, LINKS_OPENS, TEXT)).toEqual({
      target: 'bound',
      group: factoryGroupOf('links', TEXT),
    });
  });

  test('只存跟出厂默认不一样的：改回出厂默认的那一条就不存了', () => {
    const changed = rulesWith(UNTOUCHED, LINKS_OPENS, { [WEB]: { target: 'new' } });
    expect(changed).toEqual({ [WEB]: { target: 'new' } });
    const restored = rulesWith({ ...UNTOUCHED, jump: changed }, LINKS_OPENS, {
      [WEB]: { target: 'bound', group: factoryGroupOf('links', WEB) },
    });
    expect(restored).toEqual({});
  });

  test('一个页签里「新增后固定」的各组按 opens 的顺序列出组里的场景', () => {
    expect([...boundGroupsOf(UNTOUCHED, LINKS_OPENS)]).toEqual([
      [factoryGroupOf('links', TEXT), [TEXT, WEB]],
      [factoryGroupOf('links', AGENT), [AGENT]],
    ]);
  });

  test('组固定住的卡在画布上：卡被关掉了就当没有', () => {
    const group = factoryGroupOf('links', TEXT);
    const state = canvasOf([{ name: 'links', col: 0 }], { [group]: 'companion' });
    expect(groupCardOf(state, group)).toBeUndefined();
    const withCompanion = canvasOf(
      [
        { name: 'links', col: 0 },
        { name: 'companion', col: 10, tabs: [{ name: 'c1', component: VIEWER }] },
      ],
      { [group]: 'companion' },
    );
    expect(groupCardOf(withCompanion, group)).toBe(cardId('companion'));
    expect(groupCardOf(withCompanion, 'constructor')).toBeUndefined();
  });

  test('颜色按 opens 的顺序取，同组的取组里第一种的', () => {
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, TEXT)).toBe(0);
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, WEB)).toBe(0);
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, AGENT)).toBe(2);
    const split: JumpHolder = { ...UNTOUCHED, jump: { [WEB]: { target: 'new' } } };
    expect(colorSlotOf(split, LINKS_OPENS, WEB)).toBe(1);
  });
});

describe('画布上的功能（需求 0150）', () => {
  test('按卡、页签、opens 声明的顺序列出；不打开东西的组件不列', () => {
    expect(
      jumpFeaturesOf(TWO_LINK_TABS, opensOf).map(({ tabId: tab, kind }) => [tab, kind]),
    ).toEqual([
      [tabId('links'), TEXT],
      [tabId('links'), WEB],
      [tabId('links'), AGENT],
      [tabId('other'), TEXT],
      [tabId('other'), WEB],
      [tabId('other'), AGENT],
    ]);
  });

  test('同组的别的功能跨页签列出；开到哪张卡：组固定的、选择已有指定的，卡不在了、每次新增的没有', () => {
    const shared = 'group_shared';
    const state = canvasOf(
      [
        {
          name: 'links',
          col: 0,
          tabs: [
            {
              name: 'links',
              jump: {
                [TEXT]: { target: 'bound', group: shared },
                [WEB]: { target: 'existing', card: 'agent' },
                [AGENT]: { target: 'new' },
              },
            },
          ],
        },
        {
          name: 'other',
          col: 10,
          tabs: [{ name: 'other', jump: { [AGENT]: { target: 'bound', group: shared } } }],
        },
        { name: 'companion', col: 20, tabs: [{ name: 'c1', component: VIEWER }] },
        { name: 'agent', col: 30, tabs: [{ name: 'a1', component: VIEWER }] },
      ],
      { [shared]: 'companion' },
    );
    const features = jumpFeaturesOf(state, opensOf);
    const of = (tab: string, kind: string) =>
      features.find((each) => each.tabId === tabId(tab) && each.kind === kind);
    expect(of('links', TEXT)).toMatchObject({
      cardId: cardId('links'),
      isChanged: true,
      mates: [feature('other', AGENT)],
      targetCardId: cardId('companion'),
    });
    expect(of('other', AGENT)?.mates).toEqual([feature('links', TEXT)]);
    expect(of('links', WEB)).toMatchObject({ targetCardId: cardId('agent'), mates: [] });
    expect(of('links', AGENT)).toMatchObject({ targetCardId: null, rule: { target: 'new' } });
    // other 上出厂同组的文本、网页还互相是同组的；没改过、还没固定
    expect(of('other', TEXT)).toMatchObject({
      isChanged: false,
      mates: [feature('other', WEB)],
      targetCardId: null,
      factory: { target: 'bound', group: factoryGroupOf('other', TEXT) },
    });
  });
});

describe('联动设置里选目标', () => {
  test('改成每次新增、选择已有：只改这个页签的这一条', () => {
    expect(
      rulesForChoice(TWO_LINK_TABS, opensOf, { ...feature('links', WEB), target: 'new' }),
    ).toEqual({ [tabId('links')]: { [WEB]: { target: 'new' } } });
    expect(
      rulesForChoice(TWO_LINK_TABS, opensOf, {
        ...feature('links', WEB),
        target: 'existing',
        cardId: cardId('agent'),
      }),
    ).toEqual({ [tabId('links')]: { [WEB]: { target: 'existing', cardId: cardId('agent') } } });
  });

  test('从每次新增改回新增后固定：出厂那组还有人用，就单独新起一组', () => {
    const state = applied(TWO_LINK_TABS, { [tabId('links')]: { [WEB]: { target: 'new' } } });
    const next = applied(
      state,
      rulesForChoice(state, opensOf, { ...feature('links', WEB), target: 'bound' }),
    );
    expect(groupIn(next, 'links', WEB)).toMatch(/^group_/);
    expect(groupIn(next, 'links', TEXT)).toBe(factoryGroupOf('links', TEXT));
  });

  test('从每次新增改回新增后固定：出厂那组没人用了，就回出厂那组，「改过」跟着消失', () => {
    const state = applied(TWO_LINK_TABS, { [tabId('links')]: { [AGENT]: { target: 'new' } } });
    expect(rulesForChoice(state, opensOf, { ...feature('links', AGENT), target: 'bound' })).toEqual(
      { [tabId('links')]: {} },
    );
  });

  test('选的就是现在的「新增后固定」、它单独一组：组不变，只去掉「自动改的」标记', () => {
    const state = applied(TWO_LINK_TABS, {
      [tabId('links')]: { [WEB]: { target: 'bound', group: 'group_auto', autoChanged: true } },
    });
    expect(rulesForChoice(state, opensOf, { ...feature('links', WEB), target: 'bound' })).toEqual({
      [tabId('links')]: { [WEB]: { target: 'bound', group: 'group_auto' } },
    });
  });

  test('选的就是现在的样子：交回空的，什么都不动', () => {
    expect(
      rulesForChoice(TWO_LINK_TABS, opensOf, { ...feature('links', AGENT), target: 'bound' }),
    ).toEqual({});
    const state = applied(TWO_LINK_TABS, {
      [tabId('links')]: {
        [WEB]: { target: 'new' },
        [AGENT]: { target: 'existing', cardId: cardId('agent') },
      },
    });
    expect(rulesForChoice(state, opensOf, { ...feature('links', WEB), target: 'new' })).toEqual({});
    expect(
      rulesForChoice(state, opensOf, {
        ...feature('links', AGENT),
        target: 'existing',
        cardId: cardId('agent'),
      }),
    ).toEqual({});
  });

  test('原来跟别的一起固定的选「新增后固定」：拿出来单独一组，别的还在原来那组', () => {
    const next = applied(
      TWO_LINK_TABS,
      rulesForChoice(TWO_LINK_TABS, opensOf, { ...feature('links', WEB), target: 'bound' }),
    );
    expect(groupIn(next, 'links', WEB)).toMatch(/^group_/);
    expect(groupIn(next, 'links', TEXT)).toBe(factoryGroupOf('links', TEXT));
  });

  test('画布上没有的功能不能改', () => {
    expect(() =>
      rulesForChoice(TWO_LINK_TABS, opensOf, {
        ...feature('links', 'openatelier.test/missing'),
        target: 'new',
      }),
    ).toThrow('画布上没有页签 tab_links 打开 openatelier.test/missing 的功能');
    expect(() =>
      rulesForChoice(TWO_LINK_TABS, opensOf, { ...feature('viewer', TEXT), target: 'new' }),
    ).toThrow('画布上没有');
  });
});

describe('自动改的黄字点「知道了」', () => {
  test('只去掉「自动改的」标记，组不变；它已经跟别的一起固定时也还在原组，不像再选「新增后固定」那样拆出来', () => {
    const state = applied(TWO_LINK_TABS, {
      [tabId('links')]: { [WEB]: { target: 'bound', group: 'group_auto', autoChanged: true } },
      [tabId('other')]: { [TEXT]: { target: 'bound', group: 'group_auto' } },
    });
    const changes = rulesForDismissingAutoChange(state, opensOf, feature('links', WEB));
    expect(changes).toEqual({
      [tabId('links')]: { [WEB]: { target: 'bound', group: 'group_auto' } },
    });
    const next = applied(state, changes);
    expect(groupIn(next, 'links', WEB)).toBe('group_auto');
    expect(groupIn(next, 'other', TEXT)).toBe('group_auto');
    const rechosen = rulesForChoice(state, opensOf, { ...feature('links', WEB), target: 'bound' });
    expect(groupIn(applied(state, rechosen), 'links', WEB)).not.toBe('group_auto');
  });

  test('没有标记的不改；画布上没有的功能报错', () => {
    expect(rulesForDismissingAutoChange(TWO_LINK_TABS, opensOf, feature('links', WEB))).toEqual({});
    expect(() =>
      rulesForDismissingAutoChange(TWO_LINK_TABS, opensOf, feature('viewer', TEXT)),
    ).toThrow('画布上没有');
  });
});

describe('一起固定的勾选', () => {
  test('同一个页签里：在 agent 那一行勾上文本，文本并进 agent 那组，网页还留在原来那组', () => {
    const next = applied(
      TWO_LINK_TABS,
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', AGENT),
        mate: feature('links', TEXT),
        isTogether: true,
      }),
    );
    expect(groupIn(next, 'links', TEXT)).toBe(factoryGroupOf('links', AGENT));
    expect(groupIn(next, 'links', WEB)).toBe(factoryGroupOf('links', TEXT));
    expect(groupIn(next, 'links', AGENT)).toBe(factoryGroupOf('links', AGENT));
  });

  test('跨页签：勾上别的卡上的功能，改的是它那个页签，两边同组', () => {
    const changes = rulesForSameCard(TWO_LINK_TABS, opensOf, {
      feature: feature('links', AGENT),
      mate: feature('other', TEXT),
      isTogether: true,
    });
    expect(Object.keys(changes)).toEqual([tabId('other')]);
    const next = applied(TWO_LINK_TABS, changes);
    expect(groupIn(next, 'other', TEXT)).toBe(groupIn(next, 'links', AGENT));
    const features = jumpFeaturesOf(next, opensOf);
    expect(
      features.find((each) => each.tabId === tabId('links') && each.kind === AGENT)?.mates,
    ).toEqual([feature('other', TEXT)]);
  });

  test('勾上的是每次新增、选择已有的：改成跟这一组', () => {
    const state = applied(TWO_LINK_TABS, {
      [tabId('other')]: {
        [TEXT]: { target: 'new' },
        [WEB]: { target: 'existing', cardId: cardId('agent') },
      },
    });
    const afterText = applied(
      state,
      rulesForSameCard(state, opensOf, {
        feature: feature('links', AGENT),
        mate: feature('other', TEXT),
        isTogether: true,
      }),
    );
    const next = applied(
      afterText,
      rulesForSameCard(afterText, opensOf, {
        feature: feature('links', AGENT),
        mate: feature('other', WEB),
        isTogether: true,
      }),
    );
    const group = groupIn(next, 'links', AGENT);
    expect(groupIn(next, 'other', TEXT)).toBe(group);
    expect(groupIn(next, 'other', WEB)).toBe(group);
  });

  test('自己还不是「新增后固定」（刚选第四项、勾第一个）：自己先单独成组，再把勾的并进来', () => {
    const state = applied(TWO_LINK_TABS, { [tabId('links')]: { [AGENT]: { target: 'new' } } });
    const next = applied(
      state,
      rulesForSameCard(state, opensOf, {
        feature: feature('links', AGENT),
        mate: feature('other', AGENT),
        isTogether: true,
      }),
    );
    // links 上 agent 出厂那组没人用了，回到出厂那组
    expect(groupIn(next, 'links', AGENT)).toBe(factoryGroupOf('links', AGENT));
    expect(groupIn(next, 'other', AGENT)).toBe(factoryGroupOf('links', AGENT));
  });

  test('勾上的那种单独一组、有固定住的卡，自己这组还没有：整组改用它的组，沿用它的卡', () => {
    const agentGroup = factoryGroupOf('other', AGENT);
    const state = canvasOf(
      [
        { name: 'links', col: 0 },
        { name: 'other', col: 10 },
        { name: 'agent', col: 20, tabs: [{ name: 'a1', component: VIEWER }] },
      ],
      { [agentGroup]: 'agent' },
    );
    const next = applied(
      state,
      rulesForSameCard(state, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('other', AGENT),
        isTogether: true,
      }),
    );
    // links 上文本、网页原来同组，整组搬过去
    expect(groupIn(next, 'links', TEXT)).toBe(agentGroup);
    expect(groupIn(next, 'links', WEB)).toBe(agentGroup);
    expect(groupCardOf(next, agentGroup)).toBe(cardId('agent'));
  });

  test('两边都有固定住的卡：用自己这组的', () => {
    const textGroup = factoryGroupOf('links', TEXT);
    const agentGroup = factoryGroupOf('other', AGENT);
    const state = canvasOf(
      [
        { name: 'links', col: 0 },
        { name: 'other', col: 10 },
        { name: 'companion', col: 20, tabs: [{ name: 'c1', component: VIEWER }] },
        { name: 'agent', col: 30, tabs: [{ name: 'a1', component: VIEWER }] },
      ],
      { [textGroup]: 'companion', [agentGroup]: 'agent' },
    );
    const next = applied(
      state,
      rulesForSameCard(state, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('other', AGENT),
        isTogether: true,
      }),
    );
    expect(groupIn(next, 'other', AGENT)).toBe(textGroup);
    expect(groupCardOf(next, textGroup)).toBe(cardId('companion'));
  });

  test('固定住的卡已经被关掉的不算有卡', () => {
    const agentGroup = factoryGroupOf('other', AGENT);
    const state = canvasOf(
      [
        { name: 'links', col: 0 },
        { name: 'other', col: 10 },
      ],
      { [agentGroup]: 'agent' },
    );
    const next = applied(
      state,
      rulesForSameCard(state, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('other', AGENT),
        isTogether: true,
      }),
    );
    expect(groupIn(next, 'other', AGENT)).toBe(factoryGroupOf('links', TEXT));
  });

  test('去掉勾：那一个单独一组，剩下的还在原来那组；从哪一边去掉都一样', () => {
    const fromText = applied(
      TWO_LINK_TABS,
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('links', WEB),
        isTogether: false,
      }),
    );
    expect(groupIn(fromText, 'links', WEB)).toMatch(/^group_/);
    expect(groupIn(fromText, 'links', TEXT)).toBe(factoryGroupOf('links', TEXT));
    const fromWeb = applied(
      TWO_LINK_TABS,
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', WEB),
        mate: feature('links', TEXT),
        isTogether: false,
      }),
    );
    expect(groupIn(fromWeb, 'links', TEXT)).toMatch(/^group_/);
    expect(groupIn(fromWeb, 'links', WEB)).toBe(factoryGroupOf('links', TEXT));
  });

  test('跨页签去掉勾后它出厂那组没人用，就回出厂那组，「改过」跟着消失', () => {
    const together = { feature: feature('links', AGENT), mate: feature('other', AGENT) };
    const joined = applied(
      TWO_LINK_TABS,
      rulesForSameCard(TWO_LINK_TABS, opensOf, { ...together, isTogether: true }),
    );
    expect(rulesForSameCard(joined, opensOf, { ...together, isTogether: false })).toEqual({
      [tabId('other')]: {},
    });
  });

  test('已经是要的样子：不改', () => {
    expect(
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('links', WEB),
        isTogether: true,
      }),
    ).toEqual({});
    expect(
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('other', TEXT),
        isTogether: false,
      }),
    ).toEqual({});
  });

  test('同一个功能、画布上没有的功能：报错', () => {
    expect(() =>
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('links', TEXT),
        isTogether: true,
      }),
    ).toThrow('不能跟自己一起固定');
    expect(() =>
      rulesForSameCard(TWO_LINK_TABS, opensOf, {
        feature: feature('links', TEXT),
        mate: feature('gone', TEXT),
        isTogether: true,
      }),
    ).toThrow('画布上没有页签 tab_gone');
  });
});
