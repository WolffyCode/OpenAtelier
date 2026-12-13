import type { AppUpdateState } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { changesSince, isStillOffered } from './update-text.ts';

// 软件更新的规则（需求 0227、0288）：浮岛、安全模式页、设置的「关于」共用
const CURRENT = '0.3.0-beta';

function stateOf(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return { phase: 'idle', current: CURRENT, ...overrides };
}

const RELEASE = {
  version: '0.3.1-beta',
  size: 1,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [],
  canvasFormat: 1,
};

describe('更新内容', () => {
  test('更新内容只列现在用的这一版之后的；版本号认不出的不列', () => {
    const changes = [
      { version: '0.3.1-beta', title: 'fix: 新的', commit: 'aaaaaaaa' },
      { version: '0.3.0-beta', title: 'feat: 已经有了', commit: 'bbbbbbbb' },
      { version: 'not-a-version', title: '坏的', commit: 'cccccccc' },
    ];

    expect(changesSince(CURRENT, changes).map((change) => change.title)).toEqual(['fix: 新的']);
  });
});

describe('确认那一步要换到的那一版还在不在', () => {
  test('装：下好了、还是那一版才在；被撤回、换了一版、退回正在下都不在', () => {
    const target = { kind: 'install', version: RELEASE.version } as const;
    expect(isStillOffered(target, stateOf({ phase: 'ready', release: RELEASE }))).toBe(true);
    expect(isStillOffered(target, stateOf({ phase: 'available', release: RELEASE }))).toBe(false);
    const newer = { ...RELEASE, version: '0.3.2-beta' };
    expect(isStillOffered(target, stateOf({ phase: 'ready', release: newer }))).toBe(false);
  });

  test('退回：上一个版本还是那一版才在', () => {
    const target = { kind: 'swapBack', version: '0.2.9-beta' } as const;
    const previous = { version: '0.2.9-beta', canvasFormat: 1 };
    expect(isStillOffered(target, stateOf({ previous }))).toBe(true);
    expect(isStillOffered(target, stateOf())).toBe(false);
  });
});
