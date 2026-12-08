import { expect, test } from 'vitest';
import { commandPartsOf, displayPathOf, folderNameOf, shortCommandOf } from './command-paths.ts';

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

test('引号里的整个路径、等号后面的也认；分号、管道前面截住', () => {
  expect(
    commandPartsOf(
      `cat "/data/tester/work/proj/a.txt";node --out=/data/tester/work/proj/dist|tee '/data/tester/log'`,
      BASES,
    ),
  ).toEqual([
    { text: 'cat "', fullPath: null },
    { text: 'a.txt', fullPath: '/data/tester/work/proj/a.txt' },
    { text: '";node --out=', fullPath: null },
    { text: 'dist', fullPath: '/data/tester/work/proj/dist' },
    { text: "|tee '", fullPath: null },
    { text: '~/log', fullPath: '/data/tester/log' },
    { text: "'", fullPath: null },
  ]);
});

test('认不准的原样：带空格没截全的、转义的、通配的、正则、远程的、列表、有 .. 的、网址', () => {
  const unsure = [
    'rm -rf /data/tester/work/proj\\ copy/x',
    'rm -rf "/data/tester/work/proj copy"',
    "rm -rf '/data/tester backup/x'",
    'cat "/data/tester/work/proj/a b.txt"',
    'ls /data/tester/work/proj/*.ts',
    'grep "/data/tester/work/proj/.*\\.ts$" log',
    'echo /data/tester/work/proj/$NAME',
    'rsync -a ./ backup:/data/tester/work/proj',
    'PATH=/usr/bin:/data/tester/bin node',
    'cat /data/tester/work/proj/../secret.txt',
    'curl https://example.com/data/tester/work/proj',
  ];
  for (const command of unsure) {
    expect(commandPartsOf(command, BASES)).toEqual([{ text: command, fullPath: null }]);
  }
});

test('反引号里的路径：反引号不算路径的一部分', () => {
  expect(commandPartsOf('echo `cat /data/tester/work/proj/x`', BASES)).toEqual([
    { text: 'echo `cat ', fullPath: null },
    { text: 'x', fullPath: '/data/tester/work/proj/x' },
    { text: '`', fullPath: null },
  ]);
});

test('一个路径的写法：有 .. 这一段的原样，别的照对话目录、主目录缩短', () => {
  const escaping = '/data/tester/work/proj/sub/../../etc/passwd';
  expect(displayPathOf(escaping, BASES)).toBe(escaping);
  expect(displayPathOf('/data/tester/work/proj/sub/a.ts', BASES)).toBe('sub/a.ts');
  expect(displayPathOf('/data/tester/a.ts', BASES)).toBe('~/a.ts');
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
