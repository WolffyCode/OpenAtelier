import type { Fiber } from 'cordis';

/**
 * 从这个 fiber 往上到根，自己排第一。服务从调用方的 fiber 认它是谁（哪个页签、哪张设置卡、哪个弹层、哪个插件），
 * 调用方不能自报。
 */
export function fiberChain(fiber: Fiber): Fiber[] {
  const chain = [fiber];
  let current = fiber;
  while (current.parent.fiber !== current) {
    current = current.parent.fiber;
    chain.push(current);
  }
  return chain;
}
