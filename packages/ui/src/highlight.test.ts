import { expect, test } from 'vitest';
import { resolveParser } from './highlight-parsers.ts';
import { codeLinesOf, languageOfPath } from './highlight.ts';

const TWO_LINES = 'const a = "x";\n\n// 完';

test('认语言：语言名、别名、扩展名、文件名都行；不认识的没有', async () => {
  const known = ['typescript', 'ts', 'tsx', 'py', 'bash', 'json', 'Dockerfile', 'css'];
  const parsers = await Promise.all(known.map((name) => resolveParser(name)));
  expect(parsers.every((parser) => parser !== null)).toBe(true);
  expect(await resolveParser('没这种语言')).toBeNull();
});

test('切成一行一行，颜色不影响文字；没有解析器时整行一段', async () => {
  const colored = codeLinesOf(TWO_LINES, await resolveParser('ts'));
  const plain = codeLinesOf(TWO_LINES, null);
  const textOfLines = (lines: typeof plain) =>
    lines.map((line) => line.map((token) => token.text).join(''));
  expect(textOfLines(colored)).toEqual(['const a = "x";', '', '// 完']);
  expect(textOfLines(plain)).toEqual(textOfLines(colored));
  expect(colored[0]?.[0]).toMatchObject({ text: 'const', className: expect.any(String) });
  expect(plain[0]).toEqual([{ text: 'const a = "x";', className: undefined }]);
});

test('路径里认语言用的那一段', () => {
  expect(languageOfPath('src/a.test.ts')).toBe('ts');
  expect(languageOfPath('docker/Dockerfile')).toBe('Dockerfile');
  expect(languageOfPath('.gitignore')).toBe('.gitignore');
});
