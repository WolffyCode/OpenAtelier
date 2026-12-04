import { describe, expect, test } from 'vitest';
import {
  boundGroupsOf,
  colorSlotOf,
  factoryRuleOf,
  ruleOf,
  rulesForChoice,
  rulesForSameCard,
  rulesWith,
  targetCardOf,
  type JumpHolder,
} from './jump-rules.ts';
import { AGENT, cardId, LINKS_OPENS, TEXT, WEB } from './testing.ts';

const UNTOUCHED: JumpHolder = {};
const COMPANION_CARD = cardId('companion');
const AGENT_CARD = cardId('agent');

function groupOf(tab: JumpHolder, kind: string): string | undefined {
  const rule = ruleOf(tab, LINKS_OPENS, kind);
  return rule?.target === 'bound' ? rule.group : undefined;
}

describe('取规则', () => {
  test('出厂默认没写组的，组 id 就是场景 id；没声明过的场景没有规则', () => {
    expect(factoryRuleOf(LINKS_OPENS, TEXT)).toEqual({ target: 'bound', group: 'companion' });
    expect(factoryRuleOf(LINKS_OPENS, AGENT)).toEqual({ target: 'bound', group: AGENT });
    expect(factoryRuleOf({ [WEB]: { target: 'new' } }, WEB)).toEqual({ target: 'new' });
    expect(factoryRuleOf(LINKS_OPENS, 'openatelier.test/missing')).toBeUndefined();
    expect(factoryRuleOf(LINKS_OPENS, 'constructor')).toBeUndefined();
  });

  test('页签自己改过的优先，没改过的用出厂默认', () => {
    const tab: JumpHolder = { jump: { [WEB]: { target: 'new' } } };
    expect(ruleOf(tab, LINKS_OPENS, WEB)).toEqual({ target: 'new' });
    expect(ruleOf(tab, LINKS_OPENS, TEXT)).toEqual({ target: 'bound', group: 'companion' });
  });

  test('只存跟出厂默认不一样的：改回出厂默认的那一条就不存了', () => {
    const changed = rulesWith(UNTOUCHED, LINKS_OPENS, { [WEB]: { target: 'new' } });
    expect(changed).toEqual({ [WEB]: { target: 'new' } });
    const restored = rulesWith({ jump: changed }, LINKS_OPENS, {
      [WEB]: { target: 'bound', group: 'companion' },
    });
    expect(restored).toEqual({});
  });

  test('「新增后固定」的各组按 opens 的顺序列出组里的场景', () => {
    expect([...boundGroupsOf(UNTOUCHED, LINKS_OPENS)]).toEqual([
      ['companion', [TEXT, WEB]],
      [AGENT, [AGENT]],
    ]);
  });

  test('指向哪张卡：固定住的、指定的；每次新增和还没固定过的没有', () => {
    const tab: JumpHolder = {
      jump: { [WEB]: { target: 'existing', cardId: AGENT_CARD }, [AGENT]: { target: 'new' } },
      bound: { companion: COMPANION_CARD },
    };
    expect(targetCardOf(tab, LINKS_OPENS, TEXT)).toBe(COMPANION_CARD);
    expect(targetCardOf(tab, LINKS_OPENS, WEB)).toBe(AGENT_CARD);
    expect(targetCardOf(tab, LINKS_OPENS, AGENT)).toBeUndefined();
    expect(targetCardOf(UNTOUCHED, LINKS_OPENS, TEXT)).toBeUndefined();
  });

  test('颜色按 opens 的顺序取，同组的取组里第一种的', () => {
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, TEXT)).toBe(0);
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, WEB)).toBe(0);
    expect(colorSlotOf(UNTOUCHED, LINKS_OPENS, AGENT)).toBe(2);
    const split: JumpHolder = { jump: { [WEB]: { target: 'new' } } };
    expect(colorSlotOf(split, LINKS_OPENS, WEB)).toBe(1);
  });
});

describe('联动设置里选目标', () => {
  test('改成每次新增、选择已有，只存这一条', () => {
    expect(rulesForChoice(UNTOUCHED, LINKS_OPENS, { kind: WEB, target: 'new' })).toEqual({
      [WEB]: { target: 'new' },
    });
    expect(
      rulesForChoice(UNTOUCHED, LINKS_OPENS, { kind: WEB, target: 'existing', cardId: AGENT_CARD }),
    ).toEqual({ [WEB]: { target: 'existing', cardId: AGENT_CARD } });
  });

  test('从每次新增改回新增后固定：出厂那组还有人用，就单独新起一组', () => {
    const tab: JumpHolder = { jump: { [WEB]: { target: 'new' } } };
    const jump = rulesForChoice(tab, LINKS_OPENS, { kind: WEB, target: 'bound' });
    const group = groupOf({ jump }, WEB);
    expect(group).toMatch(/^group_/);
    expect(groupOf({ jump }, TEXT)).toBe('companion');
  });

  test('从每次新增改回新增后固定：出厂那组没人用了，就回出厂那组，「改过」跟着消失', () => {
    const tab: JumpHolder = { jump: { [AGENT]: { target: 'new' } } };
    expect(rulesForChoice(tab, LINKS_OPENS, { kind: AGENT, target: 'bound' })).toEqual({});
  });

  test('选的就是现在的「新增后固定」：组不变，只去掉「自动改的」标记', () => {
    const tab: JumpHolder = {
      jump: { [WEB]: { target: 'bound', group: 'group_auto', autoChanged: true } },
    };
    expect(rulesForChoice(tab, LINKS_OPENS, { kind: WEB, target: 'bound' })).toEqual({
      [WEB]: { target: 'bound', group: 'group_auto' },
    });
  });

  test('没声明过的场景不能改', () => {
    expect(() =>
      rulesForChoice(UNTOUCHED, LINKS_OPENS, { kind: 'openatelier.test/missing', target: 'new' }),
    ).toThrow('没声明会打开');
  });
});

describe('「同一张」多选', () => {
  const live = new Set([COMPANION_CARD, AGENT_CARD]);

  test('在 agent 那一行勾上文本：文本并进 agent 那组，网页还留在原来那组', () => {
    const jump = rulesForSameCard(UNTOUCHED, LINKS_OPENS, {
      kind: AGENT,
      mate: TEXT,
      liveCardIds: new Set(),
    });
    expect(groupOf({ jump }, TEXT)).toBe(AGENT);
    expect(groupOf({ jump }, WEB)).toBe('companion');
    expect(groupOf({ jump }, AGENT)).toBe(AGENT);
  });

  test('勾上的那种单独一组、有固定住的卡，这一行的组还没有：整组改用它的组，沿用它的卡', () => {
    const tab: JumpHolder = { bound: { [AGENT]: AGENT_CARD } };
    const split = rulesForSameCard(tab, LINKS_OPENS, { kind: TEXT, mate: WEB, liveCardIds: live });
    const splitTab = { ...tab, jump: split };
    const jump = rulesForSameCard(splitTab, LINKS_OPENS, {
      kind: TEXT,
      mate: AGENT,
      liveCardIds: live,
    });
    expect(groupOf({ jump }, TEXT)).toBe(AGENT);
    expect(targetCardOf({ ...tab, jump }, LINKS_OPENS, TEXT)).toBe(AGENT_CARD);
  });

  test('两边都有固定住的卡：用正在改的那一行所在组的', () => {
    const tab: JumpHolder = { bound: { companion: COMPANION_CARD, [AGENT]: AGENT_CARD } };
    const jump = rulesForSameCard(tab, LINKS_OPENS, { kind: TEXT, mate: AGENT, liveCardIds: live });
    expect(groupOf({ jump }, AGENT)).toBe('companion');
    expect(targetCardOf({ ...tab, jump }, LINKS_OPENS, AGENT)).toBe(COMPANION_CARD);
  });

  test('固定住的卡已经被关掉的不算有卡', () => {
    const tab: JumpHolder = { bound: { [AGENT]: AGENT_CARD } };
    const jump = rulesForSameCard(tab, LINKS_OPENS, {
      kind: TEXT,
      mate: AGENT,
      liveCardIds: new Set(),
    });
    expect(groupOf({ jump }, AGENT)).toBe('companion');
  });

  test('去掉勾：那一种单独一组，剩下的还在原来那组；哪一行去掉都一样', () => {
    const fromText = rulesForSameCard(UNTOUCHED, LINKS_OPENS, {
      kind: TEXT,
      mate: WEB,
      liveCardIds: live,
    });
    expect(groupOf({ jump: fromText }, WEB)).toMatch(/^group_/);
    expect(groupOf({ jump: fromText }, TEXT)).toBe('companion');
    const fromWeb = rulesForSameCard(UNTOUCHED, LINKS_OPENS, {
      kind: WEB,
      mate: TEXT,
      liveCardIds: live,
    });
    expect(groupOf({ jump: fromWeb }, TEXT)).toMatch(/^group_/);
    expect(groupOf({ jump: fromWeb }, WEB)).toBe('companion');
  });

  test('去掉勾后它出厂那组没人用，就回出厂那组，「改过」跟着消失', () => {
    const joined = rulesForSameCard(UNTOUCHED, LINKS_OPENS, {
      kind: TEXT,
      mate: AGENT,
      liveCardIds: live,
    });
    const left = rulesForSameCard({ jump: joined }, LINKS_OPENS, {
      kind: TEXT,
      mate: AGENT,
      liveCardIds: live,
    });
    expect(left).toEqual({});
  });

  test('两种不都是「新增后固定」时不能进同一张', () => {
    const tab: JumpHolder = { jump: { [WEB]: { target: 'new' } } };
    expect(() =>
      rulesForSameCard(tab, LINKS_OPENS, { kind: TEXT, mate: WEB, liveCardIds: live }),
    ).toThrow('都要是「新增后固定」');
  });
});
