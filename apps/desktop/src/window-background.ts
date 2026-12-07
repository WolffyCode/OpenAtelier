import { parseBackgroundColor } from '@openatelier/web/desktop-bridge';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FILE_NAME = 'window-background.json';

/** 窗口底色的记录（需求 0103）：页面每次贴完外观交来外框色，记在 Mac 客户端自己的数据目录里，下次建窗口先用它。 */
export interface WindowBackgroundStore {
  /** 上次记下的底色；第一次打开、文件坏了是 `undefined`。建窗口时同步要用，所以同步读。 */
  read(): string | undefined;
  /** 记下这次的底色；跟上次一样就不写。 */
  remember(color: string): Promise<void>;
}

function colorIn(stored: unknown): string {
  if (typeof stored !== 'object' || stored === null || !('color' in stored)) {
    throw new Error('窗口底色的记录不对');
  }
  return parseBackgroundColor(stored.color);
}

function readStored(file: string): string | undefined {
  try {
    const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return colorIn(stored);
  } catch {
    // 第一次打开还没有、文件坏了：窗口用默认底色，页面贴完外观马上会交来新的、重写这个文件
    return undefined;
  }
}

/** `directory` 是 Mac 客户端自己的数据目录（`userData`）。 */
export function createWindowBackgroundStore(directory: string): WindowBackgroundStore {
  const file = join(directory, FILE_NAME);
  let remembered = readStored(file);
  return {
    read: () => remembered,
    remember: async (color) => {
      if (color === remembered) {
        return;
      }
      remembered = color;
      await mkdir(directory, { recursive: true });
      await writeFile(file, JSON.stringify({ color }));
    },
  };
}
