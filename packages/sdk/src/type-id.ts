const NAME_PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const TYPE_ID_PATTERN = new RegExp(`^${NAME_PART}\\.${NAME_PART}/${NAME_PART}$`);

/**
 * 检查组件、模型、卡片类型、场景的类型 id：写成 `<插件 id>/<名字>`，插件 id 是 `<作者>.<名字>`，
 * 全小写、用短横线连词，比如 `openatelier.demo/note`。
 * @throws 写法不对时，错误信息里带上用在哪（`usage`）
 */
export function assertTypeId(typeId: string, usage: string): void {
  if (!TYPE_ID_PATTERN.test(typeId)) {
    throw new Error(
      `${usage}的 id「${typeId}」要写成 <作者>.<插件名>/<名字>，全小写、用短横线连词`,
    );
  }
}
