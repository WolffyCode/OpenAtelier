import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { defineExtensionPoint } from './extensions.ts';

describe('defineExtensionPoint（需求 0238）', () => {
  test('名字跟服务名同一条规则，版本是 大.小', () => {
    const badges = defineExtensionPoint('openatelier.test-echo-card/badges', {
      version: '1.0',
      entry: z.object({ id: z.string(), label: z.string() }),
    });
    expect(badges.name).toBe('openatelier.test-echo-card/badges');
    expect(badges.version).toBe('1.0');
  });

  test.each([
    {
      why: '小驼峰的短名',
      name: 'openatelier.canvas/canvasModes',
      version: '1.0',
      message: /短横线/,
    },
    { why: '不带插件 id', name: 'badges', version: '1.0', message: /短横线/ },
    {
      why: '版本不是 大.小',
      name: 'openatelier.canvas/canvas-modes',
      version: '1',
      message: /大\.小/,
    },
  ])('$why 时报错', ({ name, version, message }) => {
    expect(() => defineExtensionPoint(name, { version, entry: z.object({}) })).toThrow(message);
  });
});
