import { describe, expect, test } from 'vitest';
import {
  baselineText,
  compareWithBaseline,
  findStyleLiterals,
  isScannedPath,
  parseBaseline,
  type StyleLiteral,
} from './check-style-tokens.ts';

function kindsIn(path: string, content: string): string[] {
  return findStyleLiterals(path, content).map((literal) => `${literal.line}${literal.kind}`);
}

function literalsAt(line: number, count: number): StyleLiteral[] {
  return Array.from({ length: count }, () => ({ line, kind: '颜色', text: 'color: #fff;' }));
}

describe('哪些文件归门禁查（需求 0103）', () => {
  test('包、插件、入口、示例插件里的样式和 TS', () => {
    expect(isScannedPath('packages/ui/src/controls.module.css')).toBe(true);
    expect(isScannedPath('plugins/files/src/client/views/files-view.tsx')).toBe(true);
    expect(isScannedPath('apps/web/src/main.tsx')).toBe(true);
    expect(isScannedPath('tests/fixtures/plugins/test-cards/src/client/note.module.css')).toBe(
      true,
    );
  });

  test('主题数据、测试、别的地方、别的类型的文件不查', () => {
    expect(isScannedPath('packages/client-core/src/appearance/themes/dark.ts')).toBe(false);
    expect(isScannedPath('packages/workbench/src/rail/rail.test.tsx')).toBe(false);
    expect(isScannedPath('tests/e2e/settings/appearance.spec.ts')).toBe(false);
    expect(isScannedPath('docs/specs/0103-appearance-themes.md')).toBe(false);
    expect(isScannedPath('packages/ui/src/icons/logo.svg')).toBe(false);
  });
});

describe('样式里写死的颜色和字号（需求 0103）', () => {
  test('颜色：十六进制、rgb/rgba/hsl/hsla、white/black，一处算一处', () => {
    const css = [
      '.a {',
      '  color: #fafafa;',
      '  background: rgba(0, 0, 0, 0.3);',
      '  border-color: color-mix(in srgb, var(--oa-fg) 20%, white);',
      '  box-shadow: 0 0 0 1px hsl(0 0% 0%), 0 1px black;',
      '  --local: #3a414d;',
      '}',
    ].join('\n');
    expect(kindsIn('a.module.css', css)).toEqual([
      '2颜色',
      '3颜色',
      '4颜色',
      '5颜色',
      '5颜色',
      '6颜色',
    ]);
  });

  test('字号：font-size 和 font 简写里的 px、em、rem，一条声明算一处', () => {
    const css = [
      '.a { font-size: 12.5px; }',
      '.b { font: 12px/1.65 var(--oa-font-code); }',
      '.c { font-size: 0.9em; }',
      '.d { font-size: 1rem; }',
      '.e { font-size: calc(var(--oa-text-sm) - 1px); }',
    ].join('\n');
    expect(kindsIn('a.module.css', css)).toEqual(['1字号', '2字号', '3字号', '4字号', '5字号']);
  });

  test('用令牌的、注释里的、选择器和属性名里像颜色的都不算', () => {
    const css = [
      '/* 原来是 #3574f0，white 也不行 */',
      '.a:hover { color: var(--oa-fg); font-size: var(--oa-text-sm); white-space: nowrap; }',
      '.b { font: inherit; line-height: 16px; }',
    ].join('\n');
    expect(kindsIn('a.module.css', css)).toEqual([]);
  });

  test('同一行带着理由的 style-tokens 注释放行；没写理由不放行', () => {
    const css = [
      '.badge { font-size: 8.5px; /* style-tokens: 图形里的字，跟角标大小走 */ }',
      '.tile { color: #fff; /* style-tokens: */ }',
    ].join('\n');
    expect(kindsIn('a.module.css', css)).toEqual(['2颜色']);
  });

  test('TS 里写成字符串的颜色；不是字符串的不算', () => {
    const script = [
      "const LANES = ['#61afef', '#c678dd'];",
      'const site = `hsl(${hue} 46% 42%)`;',
      "const root = document.querySelector('#root');",
      'const HEX = /^#[0-9a-f]{6}$/i;',
      "const fill = 'var(--oa-accent)';",
      "const icon = '#d97757'; // style-tokens: 品牌标志的固定色",
    ].join('\n');
    expect(kindsIn('a.tsx', script)).toEqual(['1颜色', '1颜色', '2颜色']);
  });
});

describe('跟基线比（需求 0103）', () => {
  test('跟基线一样：过', () => {
    const found = new Map([['a.css', literalsAt(1, 2)]]);
    expect(compareWithBaseline(found, { 'a.css': 2 })).toEqual({
      failures: [],
      lowered: { 'a.css': 2 },
    });
  });

  test('多了、新文件有：失败，列出那个文件里每一处', () => {
    const found = new Map([
      ['a.css', literalsAt(3, 2)],
      ['new.css', literalsAt(7, 1)],
    ]);
    const { failures } = compareWithBaseline(found, { 'a.css': 1 });
    expect(failures).toEqual([
      'a.css：写死了 2 处，基线是 1，改用外观令牌：',
      '    3 行颜色：color: #fff;',
      '    3 行颜色：color: #fff;',
      'new.css：写死了 1 处，基线是 0，改用外观令牌：',
      '    7 行颜色：color: #fff;',
    ]);
  });

  test('少了、收完了：也失败，提示把基线改小；改小后的基线去掉收完的文件', () => {
    const found = new Map([['a.css', literalsAt(1, 1)]]);
    const check = compareWithBaseline(found, { 'a.css': 3, 'done.css': 2 });
    expect(check.failures).toEqual([
      'a.css：只剩 1 处，基线还写着 3，跑 pnpm check:style-tokens --lower-baseline 把基线改小',
      'done.css：只剩 0 处，基线还写着 2，跑 pnpm check:style-tokens --lower-baseline 把基线改小',
    ]);
    expect(check.lowered).toEqual({ 'a.css': 1 });
  });

  test('改小基线不会把多出来的记进去', () => {
    const found = new Map([['a.css', literalsAt(1, 5)]]);
    expect(compareWithBaseline(found, { 'a.css': 3 }).lowered).toEqual({ 'a.css': 3 });
  });
});

describe('基线表（需求 0103）', () => {
  test('读写来回一样', () => {
    const baseline = { 'a.css': 2, 'b.tsx': 1 };
    expect(parseBaseline(baselineText(baseline))).toEqual(baseline);
    expect(baselineText(baseline).endsWith('}\n')).toBe(true);
  });

  test.each([['[]'], ['null'], ['{"a.css":0}'], ['{"a.css":1.5}'], ['{"a.css":"2"}']])(
    '%s 不对，报错',
    (text) => {
      expect(() => parseBaseline(text)).toThrow('scripts/style-tokens-baseline.json');
    },
  );
});
