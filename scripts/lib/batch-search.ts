// 攒批合并时门槛挂了，找出是哪一份引起的（需求 0096）：按「前 k 份」对半找第一个让门槛挂的 k。
// 已知前 0 份（alpha 本身）过、全部 n 份挂；假定挂了以后再往后加分支也一直挂（一份的问题不会被后面的分支修好）

const HALVES = 2;

/**
 * 找第一个让门槛挂的「前 k 份」，回 k（1～total）。`isFailing(k)` 探测前 k 份，只会问 1～total-1；
 * 一共问不超过 log2(total) 向上取整次。
 * @throws 份数不是正整数时
 */
export async function findFirstFailing(
  total: number,
  isFailing: (count: number) => Promise<boolean>,
): Promise<number> {
  if (!Number.isInteger(total) || total < 1) {
    throw new Error(`至少要有一份才能找，给的是 ${String(total)}`);
  }
  let passingCount = 0;
  let failingCount = total;
  while (failingCount - passingCount > 1) {
    const middle = Math.floor((passingCount + failingCount) / HALVES);
    if (await isFailing(middle)) {
      failingCount = middle;
    } else {
      passingCount = middle;
    }
  }
  return failingCount;
}
