import { RemoteError } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { revealInFileManager } from './reveal.ts';

/** 记下要跑的系统命令，不真的跑：真跑会在这台电脑上弹出访达窗口。 */
function recordingRun(): {
  readonly commands: (readonly string[])[];
  readonly run: (file: string, args: readonly string[]) => Promise<void>;
} {
  const commands: (readonly string[])[] = [];
  return {
    commands,
    run: (file, args) => {
      commands.push([file, ...args]);
      return Promise.resolve();
    },
  };
}

describe('在文件管理器里显示一项（需求 0046）', () => {
  test('Mac：让访达打开它所在的目录并选中它', async () => {
    const { commands, run } = recordingRun();
    await revealInFileManager('/data/tester/a b.md', { platform: 'darwin', run });
    expect(commands).toEqual([['/usr/bin/open', '-R', '/data/tester/a b.md']]);
  });

  test('别的系统的后台还不会：回 UNAVAILABLE，什么都不跑', async () => {
    const { commands, run } = recordingRun();
    const error: unknown = await revealInFileManager('/data/tester/a.md', {
      platform: 'linux',
      run,
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RemoteError);
    expect(error).toMatchObject({ code: 'UNAVAILABLE' });
    expect(commands).toEqual([]);
  });
});
