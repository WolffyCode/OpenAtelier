import { expect, test } from 'vitest';
import { commandPartsOf, folderNameOf, shortCommandOf } from './command-paths.ts';

const BASES = { cwd: '/data/tester/work/proj', homePath: '/data/tester' };

test('命令里对话目录里的路径写成相对的，目录本身写 .', () => {
  expect(shortCommandOf('ls -la /data/tester/work/proj', BASES)).toBe('ls -la .');
  expect(shortCommandOf('echo card >> /data/tester/work/proj/shot.txt', BASES)).toBe(
    'echo card >> shot.txt',
  );
});

test('对话目录外、主目录下的写成 ~/…，别处的原样', () => {
  expect(shortCommandOf('cp /data/tester/a.txt /tmp/b.txt', BASES)).toBe('cp ~/a.txt /tmp/b.txt');
});

test('引号里（带空格的也行）、等号后面的路径也认；分号、管道前面截住', () => {
  expect(
    shortCommandOf(
      `cat "/data/tester/work/proj/a b.txt";node --out=/data/tester/work/proj/dist|tee /data/tester/log`,
      BASES,
    ),
  ).toBe('cat "a b.txt";node --out=dist|tee ~/log');
});

test('缩短了的那段带着完整路径，别的原样一段', () => {
  expect(commandPartsOf('rm /data/tester/work/proj/x.ts && ls', BASES)).toEqual([
    { text: 'rm ', fullPath: null },
    { text: 'x.ts', fullPath: '/data/tester/work/proj/x.ts' },
    { text: ' && ls', fullPath: null },
  ]);
  expect(commandPartsOf('pnpm test', BASES)).toEqual([{ text: 'pnpm test', fullPath: null }]);
  expect(commandPartsOf('', BASES)).toEqual([]);
});

test('不知道目录时原样', () => {
  const command = 'ls /data/tester/work/proj';
  expect(shortCommandOf(command, { cwd: null, homePath: null })).toBe(command);
});

test('目录的名字是最后一段', () => {
  expect(folderNameOf('/data/tester/work/proj')).toBe('proj');
  expect(folderNameOf('/data/tester/work/proj/')).toBe('proj');
  expect(folderNameOf('D:\\work\\proj')).toBe('proj');
  expect(folderNameOf('/')).toBe('/');
});
