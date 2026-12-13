/**
 * 插件里 import 共享模块的规矩（需求 0241、0288）：共享模块运行时由壳子提供，插件只能按名单上的名字 import；深路径
 * （`@openatelier/ui/update-text`、`react-dom/server`）会把那份代码打进插件包，运行时就有两份。打插件包（build-plugin.ts）和
 * 依赖门禁（check-dependencies.ts）都照这一份判。
 */
import { APP_SHARED_MODULES, SHARED_MODULES } from '@openatelier/sdk';

export const SHARED_MODULE_NAMES: ReadonlySet<string> = new Set([
  ...SHARED_MODULES,
  ...APP_SHARED_MODULES,
]);
const POSIX_SEPARATOR = '/';
/** 共享模块的包名：`react-dom/client` 的包是 `react-dom`，`@openatelier/sdk` 的包就是它自己。 */
const SCOPED_PACKAGE_SEGMENTS = 2;

function packageNameOf(specifier: string): string {
  const segments = specifier.split(POSIX_SEPARATOR);
  const length = specifier.startsWith('@') ? SCOPED_PACKAGE_SEGMENTS : 1;
  return segments.slice(0, length).join(POSIX_SEPARATOR);
}

const SHARED_PACKAGES: ReadonlySet<string> = new Set([...SHARED_MODULE_NAMES].map(packageNameOf));

/** 这个模块地址是不是共享模块的深路径：是就回说明，不是回 undefined。 */
export function deepSharedImportProblemOf(specifier: string): string | undefined {
  const isDeepImport =
    !SHARED_MODULE_NAMES.has(specifier) && SHARED_PACKAGES.has(packageNameOf(specifier));
  if (!isDeepImport) {
    return undefined;
  }
  return `${specifier} 是共享模块的深路径：共享模块只能按 ${[...SHARED_MODULE_NAMES].join('、')} 这些名字 import`;
}
