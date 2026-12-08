import { agentIdSchema, hostIdSchema } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import type { ChatSessionInfo } from './chat-renderers.ts';
import { shortPathOf } from './short-path.ts';

const HOME = '/data/tester';
const CWD = '/data/tester/work/proj';
const BASES = { cwd: CWD, homePath: HOME };

describe('路径在对话里的写法', () => {
  test('对话目录里的写相对路径，就是对话目录时写 .', () => {
    expect(shortPathOf(`${CWD}/notes.md`, BASES)).toBe('notes.md');
    expect(shortPathOf(`${CWD}/src/a.ts`, BASES)).toBe('src/a.ts');
    expect(shortPathOf(CWD, BASES)).toBe('.');
  });

  test('不在对话目录、在主目录下的写成 ~/…，就是主目录时写 ~', () => {
    expect(shortPathOf(`${HOME}/other/b.ts`, BASES)).toBe('~/other/b.ts');
    expect(shortPathOf(HOME, BASES)).toBe('~');
  });

  test('别处的原样', () => {
    expect(shortPathOf('/var/folders/x/shot.txt', BASES)).toBe('/var/folders/x/shot.txt');
  });

  test('主目录还不知道时只缩对话目录；两个都不知道时原样', () => {
    const noHome = { cwd: CWD, homePath: null };
    expect(shortPathOf(`${CWD}/notes.md`, noHome)).toBe('notes.md');
    expect(shortPathOf(`${HOME}/other/b.ts`, noHome)).toBe(`${HOME}/other/b.ts`);
    expect(shortPathOf(`${CWD}/notes.md`, { cwd: null, homePath: null })).toBe(`${CWD}/notes.md`);
  });

  test('目录或路径末尾带分隔符也认', () => {
    const slashed = { cwd: `${CWD}/`, homePath: `${HOME}/` };
    expect(shortPathOf(`${CWD}/notes.md`, slashed)).toBe('notes.md');
    expect(shortPathOf(`${CWD}/`, BASES)).toBe('.');
    expect(shortPathOf(`${CWD}/src/`, BASES)).toBe('src');
    expect(shortPathOf(`${HOME}/other/`, slashed)).toBe('~/other');
  });

  test('名字开头一样的兄弟目录不算在里面', () => {
    expect(shortPathOf(`${CWD}2/notes.md`, BASES)).toBe(`~/work/proj2/notes.md`);
    expect(shortPathOf('/data/tester2/a.ts', BASES)).toBe('/data/tester2/a.ts');
  });

  test('根目录不拿来缩：不会把绝对路径写得像相对路径', () => {
    expect(shortPathOf('/etc/hosts', { cwd: '/', homePath: null })).toBe('/etc/hosts');
    expect(shortPathOf('C:\\Windows\\a.ini', { cwd: 'C:\\', homePath: null })).toBe(
      'C:\\Windows\\a.ini',
    );
  });

  test('Windows 的路径：反斜杠也认，缩短后保留原来的分隔符', () => {
    const windows = { cwd: 'D:\\data\\tester\\proj', homePath: 'D:\\data\\tester' };
    expect(shortPathOf('D:\\data\\tester\\proj\\src\\a.ts', windows)).toBe('src\\a.ts');
    expect(shortPathOf('D:\\data\\tester\\notes.md', windows)).toBe('~\\notes.md');
  });

  test('本来就是相对路径的原样', () => {
    expect(shortPathOf('src/a.ts', BASES)).toBe('src/a.ts');
  });

  test('空串、已经写成 ~ 的原样', () => {
    expect(shortPathOf('', BASES)).toBe('');
    expect(shortPathOf('~', BASES)).toBe('~');
    expect(shortPathOf('~/other/b.ts', BASES)).toBe('~/other/b.ts');
  });

  test('渲染器拿到的 session 能直接传', () => {
    const session: ChatSessionInfo = {
      hostId: hostIdSchema.parse('host-a'),
      agentId: agentIdSchema.parse('00000000-0000-4000-8000-000000000001'),
      cli: null,
      model: null,
      cwd: CWD,
      homePath: HOME,
      isDraft: false,
    };
    expect(shortPathOf(`${CWD}/notes.md`, session)).toBe('notes.md');
    expect(shortPathOf(`${HOME}/other/b.ts`, session)).toBe('~/other/b.ts');
  });
});
