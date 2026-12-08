import { AGENT_SCENE } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { components } from './components.ts';

describe('agent对话树打开对话', () => {
  test('声明会打开核心定义的「对话」场景，出厂默认进同一张固定住的卡', () => {
    const [tree] = components;
    expect(tree?.opens).toEqual({ [AGENT_SCENE]: { target: 'bound' } });
  });
});
