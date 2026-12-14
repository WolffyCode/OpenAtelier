import {
  testAvailablePlugin,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
import { expect, test } from 'vitest';
import { diagnosticsOf } from './diagnostics.ts';

const CARD = testMarketPlugin({ id: 'openatelier.test-echo-card', state: 'safe-mode' });
const GREETER = testMarketPlugin({ id: 'tester.greeter', kind: 'personal', origin: 'local' });
const MISSING = testAvailablePlugin({
  id: 'openatelier.sidebar',
  kind: 'system',
  latest: testLatestPlugin(),
});

test('诊断信息（需求 0267、0288）：最前面几行、软件版本、接口级别、每个装着的插件的版本和状态；没装的不列', () => {
  const list = testPluginList({
    plugins: [CARD, MISSING, { ...GREETER, problem: { code: 'files-tampered', at: 'x' } }],
  });
  const text = diagnosticsOf(list, ['safe-mode: safe-start']);
  expect(text.split('\n')[0]).toBe('safe-mode: safe-start');
  expect(text).toContain(`app: ${list.app.version}`);
  expect(text).toContain('plugin-api: host');
  expect(text).toContain(`openatelier.test-echo-card ${CARD.version ?? ''} official safe-mode`);
  expect(text).toContain('(files-tampered)');
  expect(text).not.toContain('openatelier.sidebar');
  expect(diagnosticsOf(list).split('\n')[0]).toBe(`app: ${list.app.version}`);
});

test('没连上本机 host：只写没连上，前面几行照样带', () => {
  expect(diagnosticsOf(undefined, ['safe-mode: requested'])).toBe(
    'safe-mode: requested\nhost: not connected',
  );
  expect(diagnosticsOf(undefined)).toBe('host: not connected');
});
