import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import plugin from './plugin.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('boolean-naming', plugin.rules['boolean-naming'], {
  valid: [
    'const isOpen = true;',
    'const hasChildren = items.length > 0;',
    'const IS_DEV = false;',
    'const canEdit: boolean = check();',
    'function toggle(shouldNotify: boolean) {}',
    'class Card { isPinned = false; }',
    'interface Tab { isDirty: boolean; }',
    'const count = items.length;',
    'const _unused = true;',
  ],
  invalid: [
    { code: 'const open = true;', errors: 1 },
    { code: 'const flag = a === b;', errors: 1 },
    { code: 'const ready: boolean = check();', errors: 1 },
    { code: 'const visible = !hidden;', errors: 1 },
    { code: 'const enabled = Boolean(value);', errors: 1 },
    { code: 'function toggle(notify: boolean) {}', errors: 1 },
    { code: 'const run = (force: boolean) => force;', errors: 1 },
    { code: 'class Card { pinned = false; }', errors: 1 },
    { code: 'interface Tab { dirty: boolean; }', errors: 1 },
  ],
});

tester.run('catch-must-handle', plugin.rules['catch-must-handle'], {
  valid: [
    'try { run(); } catch (error) { throw new Error("failed", { cause: error }); }',
    'try { run(); } catch (error) { logger.warn(error); }',
    'try { run(); } catch (error) { return { ok: false, error }; }',
    'try { run(); } catch { /* 文件不存在就用默认值，下一次写入会建出来 */ }',
    'try { run(); } catch ({ message }) { report(message); }',
    'try { run(); } catch { throw new Error("failed"); }',
    {
      code: 'try { run(); } catch (error) { schedule(() => report(error)); }',
      name: '在嵌套函数里用到错误也算用了',
    },
  ],
  invalid: [
    { code: 'try { run(); } catch (error) {}', errors: 1 },
    { code: 'try { run(); } catch {}', errors: 1 },
    { code: 'try { run(); } catch (error) { retry(); }', errors: 1 },
    {
      code: 'try { run(); } catch { schedule(() => { throw new Error("x"); }); }',
      errors: 1,
      name: '嵌套函数里的 throw 不算往上抛',
    },
  ],
});

tester.run('no-unknown-cast', plugin.rules['no-unknown-cast'], {
  valid: ['const value = input as string;', 'const value: unknown = input;'],
  invalid: [
    { code: 'const value = input as unknown as Card;', errors: 1 },
    { code: 'const value = <Card>(<unknown>input);', errors: 1 },
  ],
});

tester.run('require-export-jsdoc', plugin.rules['require-export-jsdoc'], {
  valid: [
    '/** 打开一张卡片。 */\nexport function openCard() {}',
    '/** 卡片的 id。 */\nexport type CardId = string;',
    "export { openCard } from './open.ts';",
    "export * from './open.ts';",
  ],
  invalid: [
    { code: 'export function openCard() {}', errors: 1 },
    { code: '// 普通注释不算\nexport const LIMIT = 3;', errors: 1 },
    { code: 'export default function openCard() {}', errors: 1 },
  ],
});
