import { describe, expect, test } from 'vitest';
import { findFirstFailing } from './batch-search.ts';

/** 假门槛：前 k 份里含有第 `culprit` 份就挂；记下探测过哪些 k。 */
function probeWithCulprit(culprit: number) {
  const probed: number[] = [];
  const isFailing = async (count: number): Promise<boolean> => {
    probed.push(count);
    return count >= culprit;
  };
  return { probed, isFailing };
}

describe('对半找第一个让门槛挂的分支', () => {
  test('每个位置都能找到，探测次数不超过 log2(n) 向上取整', async () => {
    const total = 7;
    for (let culprit = 1; culprit <= total; culprit += 1) {
      const probe = probeWithCulprit(culprit);
      expect(await findFirstFailing(total, probe.isFailing)).toBe(culprit);
      expect(probe.probed.length).toBeLessThanOrEqual(Math.ceil(Math.log2(total)));
      expect(probe.probed.every((count) => count > 0 && count < total)).toBe(true);
    }
  });

  test('只有一份时不用探测，就是它', async () => {
    const probe = probeWithCulprit(1);
    expect(await findFirstFailing(1, probe.isFailing)).toBe(1);
    expect(probe.probed).toEqual([]);
  });

  test('份数不是正整数时报错', async () => {
    await expect(findFirstFailing(0, async () => true)).rejects.toThrow('至少要有一份');
  });
});
