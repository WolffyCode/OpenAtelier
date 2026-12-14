import { describe, expect, test } from 'vitest';
import {
  settingsContributionProblems,
  type SettingsContribution,
} from './settings-contribution.ts';

const OPEN_PAGES = new Set(['openatelier.settings/general', 'openatelier.settings/appearance']);
const isOpenPage = (pageId: string): boolean => OPEN_PAGES.has(pageId);

function tab(
  overrides: Partial<SettingsContribution> & Pick<SettingsContribution, 'id' | 'place'>,
) {
  return { title: '一页', content: `${overrides.id.split('/')[0] ?? ''}/content`, ...overrides };
}

describe('谁能挂在哪（需求 0270，设置注册时那一层）', () => {
  const system = { id: 'openatelier.canvas', kind: 'system' } as const;
  const thirdParty = { id: 'tester.notes', kind: 'personal' } as const;

  test('系统插件挂到设置开放的页：收', () => {
    const section = tab({
      id: 'openatelier.canvas/open-display',
      place: { kind: 'section', page: 'openatelier.settings/general' },
    });
    const subpage = tab({
      id: 'openatelier.canvas/modes',
      place: { kind: 'subpage', parent: 'openatelier.settings/general' },
    });
    expect(settingsContributionProblems(system, [section, subpage], isOpenPage)).toEqual([]);
  });

  test('系统插件挂到设置没开放的页：拒', () => {
    const section = tab({
      id: 'openatelier.canvas/keys',
      place: { kind: 'section', page: 'openatelier.settings/shortcuts' },
    });
    expect(settingsContributionProblems(system, [section], isOpenPage)).toEqual([
      { tabId: section.id, message: 'openatelier.settings/shortcuts 不是设置开放给别人挂的页' },
    ]);
  });

  test('第三方插件往系统组插一节、开页：拒', () => {
    const section = tab({
      id: 'tester.notes/section',
      place: { kind: 'section', page: 'openatelier.settings/general' },
    });
    const page = tab({ id: 'tester.notes/page', place: { kind: 'page', group: 'system' } });
    const problems = settingsContributionProblems(thirdParty, [section, page], isOpenPage);
    expect(problems.map(({ tabId }) => tabId)).toEqual([section.id, page.id]);
  });

  test('第三方插件在组件组、主机组开页，挂子页、插节在自己的页下面：收', () => {
    const page = tab({ id: 'tester.notes/page', place: { kind: 'page', group: 'components' } });
    const hostPage = tab({ id: 'tester.notes/host', place: { kind: 'page', group: 'host' } });
    const subpage = tab({ id: 'tester.notes/sub', place: { kind: 'subpage', parent: page.id } });
    const section = tab({
      id: 'tester.notes/section',
      place: { kind: 'section', page: subpage.id },
    });
    const tabs = [page, hostPage, subpage, section];
    expect(settingsContributionProblems(thirdParty, tabs, isOpenPage)).toEqual([]);
  });

  test('id、内容不在自己名下：拒（装的时候、注册的时候只靠这一条，一审 S10）', () => {
    const othersId = tab({
      id: 'other.plugin/page',
      place: { kind: 'page', group: 'components' },
      content: 'tester.notes/settings',
    });
    const othersContent = tab({
      id: 'tester.notes/page',
      place: { kind: 'page', group: 'components' },
      content: 'other.plugin/settings',
    });
    expect(settingsContributionProblems(thirdParty, [othersId], isOpenPage)).toEqual([
      { tabId: othersId.id, message: 'other.plugin/page 不在 tester.notes 名下' },
    ]);
    expect(settingsContributionProblems(thirdParty, [othersContent], isOpenPage)).toEqual([
      { tabId: othersContent.id, message: '内容 other.plugin/settings 不是自己的组件' },
    ]);
  });

  test('hasSubpagesInNav 只有页能写：子页、节写了拒（需求 0301）', () => {
    const page = tab({
      id: 'tester.notes/page',
      place: { kind: 'page', group: 'components' },
      hasSubpagesInNav: true,
    });
    const subpage = tab({
      id: 'tester.notes/sub',
      place: { kind: 'subpage', parent: page.id },
      hasSubpagesInNav: true,
    });
    const section = tab({
      id: 'tester.notes/section',
      place: { kind: 'section', page: page.id },
      hasSubpagesInNav: false,
    });
    const message = 'hasSubpagesInNav 只有新开一页能写：子页、节不往左栏里放东西';
    expect(settingsContributionProblems(thirdParty, [page, subpage, section], isOpenPage)).toEqual([
      { tabId: subpage.id, message },
      { tabId: section.id, message },
    ]);
  });

  test('往一节里挂：拒', () => {
    const page = tab({ id: 'tester.notes/page', place: { kind: 'page', group: 'components' } });
    const section = tab({ id: 'tester.notes/section', place: { kind: 'section', page: page.id } });
    const inner = tab({ id: 'tester.notes/inner', place: { kind: 'section', page: section.id } });
    expect(settingsContributionProblems(thirdParty, [page, section, inner], isOpenPage)).toEqual([
      { tabId: inner.id, message: 'tester.notes/section 是一节，不能往里挂' },
    ]);
  });
});
