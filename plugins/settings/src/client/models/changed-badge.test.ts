import { createMemoryConfig } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { generalBadgeSourceOf } from './general.ts';
import { shortcutsBadgeSourceOf } from './shortcuts.ts';
import { fakeCatalog, SAMPLE_SHORTCUTS, shellGroupOf } from './testing.ts';

// 左栏「通用」「快捷键」后面「改过设置」的蓝点（需求 0300）
function changedItems(count: number) {
  return { 'zh-CN': `改过 ${String(count)} 项`, en: `${String(count)} changed` };
}
describe('改过设置的蓝点', () => {
  test('「通用」：都是默认没有点；改了语言、打开时显示，几项就写改过几项；文件变了就通知', () => {
    const config = createMemoryConfig();
    const badge = generalBadgeSourceOf(config);
    const listener = vi.fn<() => void>();
    const stop = badge.subscribe(listener);
    expect(badge.get()).toBeNull();
    config.write('general', { language: 'en' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(badge.get()).toEqual({ kind: 'dot', tone: 'info', summary: changedItems(1) });
    config.write('general', { language: 'en', startup: 'first-canvas' });
    expect(badge.get()).toEqual({ kind: 'dot', tone: 'info', summary: changedItems(2) });
    stop();
  });

  test('「快捷键」：改过的键、改成不用的都算；改回默认就没有点；清单、键位文件变了都通知', () => {
    const config = createMemoryConfig();
    const { newCardRight, nextCard } = SAMPLE_SHORTCUTS;
    const { catalog, change } = fakeCatalog([shellGroupOf([newCardRight])]);
    const badge = shortcutsBadgeSourceOf(catalog, config, 'mac');
    const listener = vi.fn<() => void>();
    const stop = badge.subscribe(listener);
    expect(badge.get()).toBeNull();
    config.write('keybindings', { overrides: { mac: { 'shell:newCardRight': [] } } });
    expect(badge.get()).toEqual({
      kind: 'dot',
      tone: 'info',
      summary: { 'zh-CN': '改过 1 条', en: '1 changed' },
    });
    change([shellGroupOf([newCardRight, nextCard])]);
    expect(listener).toHaveBeenCalledTimes(2);
    config.write('keybindings', { overrides: { mac: { 'shell:newCardRight': ['Meta+D'] } } });
    expect(badge.get()).toBeNull();
    stop();
  });
});
