import { describe, expect, test } from 'vitest';
import { hasCardLinks, linksOfCanvas, linksOfCard } from './jump-links.ts';
import {
  AGENT,
  canvasOf,
  cardId,
  factoryGroupOf,
  opensOf,
  tabId,
  TEXT,
  VIEWER,
  WEB,
} from './testing.ts';

// 链接页签：文本、网页同组固定在 companion；agent 指定开进 note；另一个链接页签固定到自己所在的卡（不画）；
// note 上那个页签的组固定的卡已经关掉了（不画）
const LINKED = canvasOf(
  [
    {
      name: 'links',
      col: 0,
      tabs: [
        { name: 'links', jump: { [AGENT]: { target: 'existing', card: 'note' } } },
        { name: 'self', jump: { [TEXT]: { target: 'existing', card: 'links' } } },
      ],
    },
    { name: 'companion', col: 8, tabs: [{ name: 'viewer', component: VIEWER }] },
    { name: 'note', col: 16, tabs: [{ name: 'gone' }] },
  ],
  { [factoryGroupOf('links', TEXT)]: 'companion', [factoryGroupOf('gone', TEXT)]: 'closed' },
);

describe('连线', () => {
  test('同一个页签连到同一张卡的几种场景算一条，按 opens 的顺序；自己所在的卡、不在了的卡不画', () => {
    expect(linksOfCanvas(LINKED, opensOf)).toEqual([
      {
        fromTabId: tabId('links'),
        fromCardId: cardId('links'),
        toCardId: cardId('companion'),
        kinds: [TEXT, WEB],
        targets: ['bound', 'bound'],
        colorSlot: 0,
      },
      {
        fromTabId: tabId('links'),
        fromCardId: cardId('links'),
        toCardId: cardId('note'),
        kinds: [AGENT],
        targets: ['existing'],
        colorSlot: 2,
      },
    ]);
  });

  test('一张卡的联动：卡里页签连出去的，别的卡连进来的', () => {
    const companion = linksOfCard(LINKED, cardId('companion'), opensOf);
    expect(companion.outgoing).toEqual([]);
    expect(companion.incoming.map((link) => link.fromTabId)).toEqual([tabId('links')]);
    expect(hasCardLinks(companion)).toBe(true);
    expect(linksOfCard(LINKED, cardId('links'), opensOf).outgoing).toHaveLength(2);
    const lonely = canvasOf([{ name: 'alone', col: 0, tabs: [{ name: 'v', component: VIEWER }] }]);
    expect(hasCardLinks(linksOfCard(lonely, cardId('alone'), opensOf))).toBe(false);
  });

  test('组跨了页签（需求 0150）：组里每个功能所在的页签都连到组固定的那张卡', () => {
    const group = factoryGroupOf('links', TEXT);
    const state = canvasOf(
      [
        { name: 'links', col: 0 },
        {
          name: 'other',
          col: 8,
          tabs: [{ name: 'other', jump: { [AGENT]: { target: 'bound', group } } }],
        },
        { name: 'companion', col: 16, tabs: [{ name: 'viewer', component: VIEWER }] },
      ],
      { [group]: 'companion' },
    );
    expect(
      linksOfCard(state, cardId('companion'), opensOf).incoming.map((link) => [
        link.fromTabId,
        link.kinds,
      ]),
    ).toEqual([
      [tabId('links'), [TEXT, WEB]],
      [tabId('other'), [AGENT]],
    ]);
  });
});
