/**
 * 在合并钩子里跑测试时，Git 会传进真实仓库的位置和索引；用例在临时仓库里起 git 之前要先拿掉，不然改的是真实仓库。
 */
export const GIT_LOCATION_VARIABLES: readonly string[] = [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
];

/** 当前环境去掉这些变量以后的副本，给临时仓库里的子进程用。 */
export function environmentWithout(names: readonly string[]): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  names.forEach((name) => Reflect.deleteProperty(environment, name));
  return environment;
}
