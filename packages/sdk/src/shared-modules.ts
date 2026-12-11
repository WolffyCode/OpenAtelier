// 共享模块（需求 0237）：插件和壳子必须共用同一份的模块。打插件包时它们都设成 external，运行时由壳子提供：页面经 import map
// 指到壳子构建出来的那一份，host 经模块解析钩子指到自己那一份。表只在这里写一份，构建、打包、装载都读它。

/**
 * 插件能直接 import 的共享模块。React 一家、zod、cordis 的类和登记表要全局一份：多一份 React，hooks 就报错；
 * 多一份 sdk（连同它转出的 protocol），`instanceof RemoteError` 就认不出。
 */
export const SHARED_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'zod',
  'cordis',
  '@openatelier/sdk',
  '@openatelier/ui',
] as const;

/**
 * 只给壳子和 sdk 共用、插件不许直接 import 的共享模块：sdk、ui 把它们打进自己里面，壳子的代码又直接 import 它们，
 * 不一起共享的话页面上就有两份。protocol、config 由依赖边界拦着插件直接用；`react/jsx-dev-runtime` 没人拦（插件本来就依赖
 * react），它是不按生产模式构建时 JSX 编出来的导入（开发服务器、开发模式的构建），壳子和 ui 都会用到。插件包要按生产模式的 JSX
 * 打，这一条由打插件包和插件检查守。
 */
export const APP_SHARED_MODULES = [
  '@openatelier/protocol',
  '@openatelier/config',
  'react/jsx-dev-runtime',
] as const;

/** 一个共享模块的名字：import 时写的那个说明符。 */
export type SharedModuleName =
  (typeof SHARED_MODULES)[number] | (typeof APP_SHARED_MODULES)[number];
