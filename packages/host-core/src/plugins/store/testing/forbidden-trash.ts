/**
 * 不该走到「移进废纸篓」的地方（建插件仓只为放包、读记录的测试和测试帮手）交这个：真走到了就抛，当场暴露，也绝不会动到
 * 主人的废纸篓（插件仓的 `moveToTrash` 必填，需求 0254）。
 */
export async function forbiddenTrash(path: string): Promise<void> {
  throw new Error(`这里不该移进废纸篓：${path}`);
}
