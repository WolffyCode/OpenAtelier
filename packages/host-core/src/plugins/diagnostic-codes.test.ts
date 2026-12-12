// 诊断码只有 sdk 的 PLUGIN_DIAGNOSTIC_CODES 一张表（界面按它选文案）：扫一遍产出诊断的源码，写死在里面的码都得在表里，
// 不然界面只能原样显示一个码。提示的码经 NOTICE_CODES 取，类型上已经跟表绑着（satisfies）。反过来，表里的码也都得有人产出：
// 表是插件接口的一部分，没人产出的码留在里面，插件作者会以为它会出现（需求 0261 删过 10 个第 1 版留下的）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPluginDiagnosticCode, PLUGIN_DIAGNOSTIC_CODES } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { NOTICE_CODES } from './market/plugin-notices.ts';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
// 产出插件诊断的几处：host 的插件机制、页面内核、sdk 的加载和规则
const SCANNED = ['packages/host-core/src', 'packages/client-core/src', 'packages/sdk/src'];
// 写成 `code: '<小写>'` 或 `failure('<小写>'` 的；大写的是协议的错误码（RemoteError），不算
const CODE_PATTERNS = [/\bcode: '([a-z][a-z0-9-]*)'/g, /\bfailure\('([a-z][a-z0-9-]*)'/g];
// 码表自己：反查产出时不算它
const CODE_TABLE = 'packages/sdk/src/plugin-api.ts';

function sourceFiles(): string[] {
  const listed = execFileSync('git', ['ls-files', '--', ...SCANNED], {
    cwd: REPOSITORY_ROOT,
    encoding: 'utf8',
  });
  return listed.split('\n').filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
}

function codesIn(file: string): { file: string; code: string }[] {
  const text = readFileSync(join(REPOSITORY_ROOT, file), 'utf8');
  return CODE_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({ file, code: match[1] ?? '' })),
  );
}

describe('插件诊断码都在 sdk 的表里（需求 0256）', () => {
  test('源码里写死的诊断码都认得；扫得到东西', () => {
    const found = sourceFiles().flatMap(codesIn);
    expect(found.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['service-missing', 'already-installed', 'bad-signature']),
    );
    expect(found.filter(({ code }) => !isPluginDiagnosticCode(code))).toEqual([]);
  });

  test('提示的码都认得', () => {
    expect(Object.values(NOTICE_CODES).filter((code) => !isPluginDiagnosticCode(code))).toEqual([]);
  });

  test('表里的每个码，产出诊断的源码里都写着（码表自己不算）', () => {
    const producers = sourceFiles()
      .filter((file) => file !== CODE_TABLE)
      .map((file) => readFileSync(join(REPOSITORY_ROOT, file), 'utf8'));
    const unproduced = PLUGIN_DIAGNOSTIC_CODES.filter(
      (code) => !producers.some((text) => text.includes(`'${code}'`)),
    );
    expect(unproduced).toEqual([]);
  });
});
