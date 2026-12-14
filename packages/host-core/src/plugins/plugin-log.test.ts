import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test, expect } from 'vitest';
import { pluginLogOf } from './plugin-log.ts';

const CARD = 'openatelier.test-echo-card';
const AT = '2026-12-11T08:00:00.000Z';

// 路径带中文和空格：日志在数据目录里，数据目录可能在这样的地方
async function logFileWith(text: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), '插件 日志-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'host.log');
  await writeFile(path, text);
  return path;
}

function line(level: string, name: string, text: string): string {
  return `${AT} ${level} [${name}] ${text}\n`;
}

test('只回按边界提到这个 id 的行：更长的名字、别的 id 的后半截不算；句末句点、<id>/<组件> 算', async () => {
  const path = await logFileWith(
    [
      line('warn', 'plugins', `插件 ${CARD} 0.0.1 起不来，停用了`),
      line('warn', 'plugins', `插件 ${CARD}-x 起不来`),
      line('info', 'plugins', `插件 x.${CARD} 起好了`),
      line('error', 'plugins', `登记 ${CARD}/view 失败。`),
      line('info', 'plugins', `卸载了 ${CARD}.`),
      line('info', 'host', 'host 启动'),
    ].join(''),
  );

  const log = await pluginLogOf(path, CARD);

  expect(log.lines.map(({ text }) => text)).toEqual([
    `插件 ${CARD} 0.0.1 起不来，停用了`,
    `登记 ${CARD}/view 失败。`,
    `卸载了 ${CARD}.`,
  ]);
  expect(log.lines[0]).toEqual({
    at: AT,
    level: 'warn',
    text: `插件 ${CARD} 0.0.1 起不来，停用了`,
  });
  expect(log.isTruncated).toBe(false);
});

test('logger 名字是这个 id 的行也算；一条带换行的（错误栈）整条回来', async () => {
  const path = await logFileWith(
    `${line('error', CARD, 'apply 抛错')}    at apply (index.js:1:1)\n    at run (loader.js:2:2)\n${line('info', 'host', '别的')}`,
  );

  const log = await pluginLogOf(path, CARD);

  expect(log.lines).toEqual([
    {
      at: AT,
      level: 'error',
      text: 'apply 抛错\n    at apply (index.js:1:1)\n    at run (loader.js:2:2)',
    },
  ]);
});

test('超过 500 条只回最后 500 条，写明前面还有', async () => {
  const entries = Array.from({ length: 520 }, (_, index) =>
    line('info', 'plugins', `${CARD} 第 ${index} 条`),
  );
  const path = await logFileWith(entries.join(''));

  const log = await pluginLogOf(path, CARD);

  expect(log.lines).toHaveLength(500);
  expect(log.lines[0]?.text).toBe(`${CARD} 第 20 条`);
  expect(log.lines.at(-1)?.text).toBe(`${CARD} 第 519 条`);
  expect(log.isTruncated).toBe(true);
});

test('日志文件很大时只读末尾一段：前面的不回，写明前面还有；从一条中间读起的那半条丢掉', async () => {
  const early = line('warn', 'plugins', `${CARD} 很早的一条`);
  const filler = line('info', 'host', 'x'.repeat(2 * 1024 * 1024));
  const recent = line('warn', 'plugins', `${CARD} 最近的一条`);
  const path = await logFileWith(`${early}${filler}${recent}`);

  const log = await pluginLogOf(path, CARD);

  expect(log.lines.map(({ text }) => text)).toEqual([`${CARD} 最近的一条`]);
  expect(log.isTruncated).toBe(true);
});

test('还没有日志文件：回空的', async () => {
  const directory = await mkdtemp(join(tmpdir(), '插件 日志-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  const log = await pluginLogOf(join(directory, 'host.log'), CARD);

  expect(log).toEqual({ lines: [], isTruncated: false });
});
