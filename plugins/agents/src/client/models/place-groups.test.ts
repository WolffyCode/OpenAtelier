import { workspaceSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { placeGroupsOf, shortPath } from './place-groups.ts';

const HOME = '/data/tester';

function workspaceAt(path: string, kind = 'project') {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return workspaceSchema.parse({ id: path, path, name, kind });
}

const WORKSPACES = [
  workspaceAt(`${HOME}/code/admin`),
  workspaceAt(`${HOME}/notes`),
  workspaceAt(`${HOME}/code/web`),
  workspaceAt('/srv/shared'),
  workspaceAt(`${HOME}/private/chat-1`, 'private'),
];

describe('目录按上一级归在一起', () => {
  test('路径只在组名上写一遍，主目录写成 ~；私有目录不列', () => {
    const groups = placeGroupsOf(WORKSPACES, { query: '', homePath: HOME });
    expect(
      groups.map((group) => [group.parent, group.workspaces.map((each) => each.name)]),
    ).toEqual([
      ['~/code', ['admin', 'web']],
      ['~', ['notes']],
      ['/srv', ['shared']],
    ]);
  });

  test('按名字和路径搜，空组不留', () => {
    const groups = placeGroupsOf(WORKSPACES, { query: 'CODE/w', homePath: HOME });
    expect(groups.map((group) => group.parent)).toEqual(['~/code']);
    expect(groups[0]?.workspaces.map((each) => each.name)).toEqual(['web']);
  });
});

test('主目录的写法：不误伤名字开头一样的目录；不知道主目录时原样', () => {
  expect(shortPath(HOME, HOME)).toBe('~');
  expect(shortPath(`${HOME}-old/web`, HOME)).toBe(`${HOME}-old/web`);
  expect(shortPath(`${HOME}/web`, null)).toBe(`${HOME}/web`);
});
