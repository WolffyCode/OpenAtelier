import { z } from '@openatelier/sdk';

// 搜索跳过来、别处打开到某一行时，两个系统页签的提示都写成 { row }，视图把那一行滚出来、亮一下

/** 要露出来的那一行和第几次：同一行再来一次，界面靠次数知道要再亮一下。 */
export interface RevealedRow {
  readonly row: string | null;
  readonly count: number;
}

/** 还没有要露出来的行。 */
export const NOTHING_REVEALED: RevealedRow = { row: null, count: 0 };

const hintsSchema = z.object({ row: z.string() });

/** 标准命令 `reveal` 的声明。 */
export const revealCommand = {
  input: z.object({ target: z.unknown(), hints: z.unknown() }),
  output: z.void(),
  describe: '打开到它时调：露出提示里写的那一行',
  visibility: 'internal',
  risk: 'read',
} as const;

/** 照提示换要露出来的行；没有提示、不认识的提示都不动。 */
export function revealRow(current: RevealedRow, hints: unknown): RevealedRow {
  const parsed = hintsSchema.safeParse(hints);
  return parsed.success ? { row: parsed.data.row, count: current.count + 1 } : current;
}

/** 这一行要露出来第几次；不是它时是 0。交给 `SettingsRow` 的 `revealCount`。 */
export function revealCountOf(revealed: RevealedRow, row: string): number {
  return revealed.row === row ? revealed.count : 0;
}
