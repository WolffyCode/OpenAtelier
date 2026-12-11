/**
 * Git 在钩子里会给子进程带上真实仓库的位置和索引（`GIT_DIR` 这几个），它们比 `-C`、`cwd` 优先：带着它们在别的仓库
 * （测试的临时仓库、发版脚本给定的检出）里起 git，读写的其实是真实仓库。在别的仓库里起 git 之前一律拿掉。
 * 2026-12-10 一次合并钩子里，发版测试就这样往真实仓库里提交、打 tag、改配置。
 */
export const GIT_LOCATION_VARIABLES: readonly string[] = [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
];

/** 当前环境去掉这些变量以后的副本，给在别的仓库里起 git 的子进程用。 */
export function environmentWithout(names: readonly string[]): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  names.forEach((name) => Reflect.deleteProperty(environment, name));
  return environment;
}
