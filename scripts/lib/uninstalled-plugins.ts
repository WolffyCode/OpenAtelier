/**
 * 卸载了的插件放在仓库根的这个目录（需求 0253），不参与任何检查。门禁、改动范围、端到端配置都按它认，不各写一份（需求 0262）。
 * 以 / 结尾，按路径前缀比。
 */
export const UNINSTALLED_PLUGINS_DIRECTORY = 'uninstalled-plugins/';
