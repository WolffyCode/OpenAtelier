import { RemoteError } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import { assertConfigAccess } from './config-access.ts';
import type { PluginRole } from './plugin-api.ts';

const roles: readonly PluginRole[] = ['system', 'builtin', 'third-party'];
test.each(roles)('%s 只读写自己的插件分类，核心分类能读且只有 system 能写', async (role) => {
  const owner = { id: 'alice.board', role };
  for (const operation of ['read', 'write'] as const) {
    expect(() => assertConfigAccess('alice.board', operation, owner)).not.toThrow();
    expect(() => assertConfigAccess('bob.notes', operation, owner)).toThrow(
      expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    );
  }
  expect(() => assertConfigAccess('general', 'read', owner)).not.toThrow();
  const outcome: unknown = await Promise.resolve()
    .then(() => assertConfigAccess('general', 'write', owner))
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  const expectedCode = role === 'system' ? undefined : 'PERMISSION_DENIED';
  expect(outcome instanceof RemoteError ? outcome.code : outcome).toBe(expectedCode);
});

test('没有插件身份的核心调用不受限制', () => {
  for (const category of ['general', 'alice.board']) {
    for (const operation of ['read', 'write'] as const) {
      expect(() => assertConfigAccess(category, operation, undefined)).not.toThrow();
    }
  }
});
