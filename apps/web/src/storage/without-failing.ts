/** 存不了、读不到都不抛错的调用：留在浏览器里的东西坏了只当没留过，结果给 `undefined`。 */
export function withoutFailing<Result>(action: () => Result): Result | undefined {
  try {
    return action();
  } catch {
    // 留着的坏了、浏览器不让用，都当没留过：只是启动时先用默认值，连上 host 就对了
    return undefined;
  }
}
