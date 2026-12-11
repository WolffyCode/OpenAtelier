/**
 * 分栏视图从哪一级开始排第一列（照访达）。`segments` 是后台给的、从根到目标目录的每一级路径。
 * 原来的第一列还是目标的上级或者就是目标，就不变，往深处走时左边的列留着；不然（头一次打开、跳到了别处）
 * 从目标的上一级开始，目标是根目录时从根开始。
 * @throws `segments` 是空的时：后台给的路径至少有根这一级
 */
export function columnRoot(previousRoot: string | undefined, segments: readonly string[]): string {
  if (previousRoot !== undefined && segments.includes(previousRoot)) {
    return previousRoot;
  }
  const root = segments.slice(0, -1).at(-1) ?? segments.at(-1);
  if (root === undefined) {
    throw new Error('分栏要从哪一级开始排不出来：后台给的路径一级都没有');
  }
  return root;
}
