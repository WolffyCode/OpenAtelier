import { expect, test } from 'vitest';
import { findLocalPaths } from './check-public-hygiene.ts';

// 拼出来的路径，免得本文件自己被检查拦下
const MAC_HOME = ['', 'Users', 'alice', 'project'].join('/');
const LINUX_HOME = ['', 'home', 'bob', 'repo'].join('/');
const WINDOWS_HOME = ['C:', 'Users', 'carol'].join('\\');

test('认得出各平台的本机路径', () => {
  const content = [`cd ${MAC_HOME}`, 'ok line', `see ${LINUX_HOME}`, `dir ${WINDOWS_HOME}`].join(
    '\n',
  );
  expect(findLocalPaths(content)).toEqual([
    `1：cd ${MAC_HOME}`,
    `3：see ${LINUX_HOME}`,
    `4：dir ${WINDOWS_HOME}`,
  ]);
});

test('~ 开头和相对路径不算', () => {
  expect(findLocalPaths('~/.openatelier/config\n../../person/repo\n./scripts/check.ts')).toEqual(
    [],
  );
});
