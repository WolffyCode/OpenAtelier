// 这个窗口是谁（需求 0265）：host 按它记界面系统插件的版本组、这一次启动还能整页重载几次。放在 sessionStorage 里：整页重载
// 还是它，新开的窗口是新的
const WINDOW_ID_KEY = 'openatelier:window-id';

/** 这个窗口的 id：sessionStorage 里有就用它，没有就新建一个记进去。 */
export function windowIdOf(storage: Pick<Storage, 'getItem' | 'setItem'>): string {
  const existing = storage.getItem(WINDOW_ID_KEY);
  if (existing !== null && existing !== '') {
    return existing;
  }
  const created = crypto.randomUUID();
  storage.setItem(WINDOW_ID_KEY, created);
  return created;
}
