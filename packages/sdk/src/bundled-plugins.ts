import { z } from 'zod';
import { isPluginId } from '@openatelier/protocol';

/**
 * 出厂清单 `plugins/bundled.json`（需求 0106）：随软件出厂的插件和它们的角色。是软件的属性，不是插件的：插件自己的
 * 清单里写不了角色，第三方插件就没法自称系统插件。只写 id 和角色，不写版本（版本只在各自的 `plugin.json`）。
 * 跟着软件一起改、一起发，所以按当前格式严格校验，写错了启动就报。
 */

/** 本机认得的出厂清单格式。 */
export const BUNDLED_PLUGINS_FORMAT = 1;

/** 出厂插件的角色：`system` 设置分在「系统」、不能停用；`builtin` 能停用。 */
export const BUNDLED_PLUGIN_ROLES = ['system', 'builtin'] as const;

/** 出厂插件怎么更新：`with-app` 只随软件更新；`separate` 能单独更新。 */
export const BUNDLED_UPDATE_MODES = ['with-app', 'separate'] as const;

const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const CORE_SERVICE_NAME = /^[a-z][A-Za-z0-9]*$/;

// 相对数据目录、不许绝对路径和 ..：每一段只许字母数字和 . _ -，不以 . 开头
function isDataDirectory(path: string): boolean {
  return path.split('/').every((segment) => PATH_SEGMENT.test(segment));
}

const bundledPluginSchema = z.strictObject({
  id: z.string().refine(isPluginId, '要写成 <作者>.<名字>，全小写、用短横线连词'),
  role: z.enum(BUNDLED_PLUGIN_ROLES),
  update: z.enum(BUNDLED_UPDATE_MODES),
  /** 这个插件后台半的私有目录，相对 `$OPENATELIER_HOME`；不写就是 `data/<插件 id>`。只有出厂插件能指定。 */
  dataDir: z
    .string()
    .refine(isDataDirectory, '要写相对数据目录的路径，不许 .. 和绝对路径')
    .optional(),
  /** 它能提供的核心服务（短名，比如 `agents`）；别的插件不能提供核心名字的服务。 */
  provides: z.array(z.string().regex(CORE_SERVICE_NAME, '核心服务名是小驼峰的短名')).optional(),
});

/** 出厂清单的一项。 */
export type BundledPlugin = z.output<typeof bundledPluginSchema>;

/** 出厂清单的 schema：一个 id 只能出现一次。 */
export const bundledPluginsSchema = z
  .strictObject({
    $schema: z.string().optional(),
    formatVersion: z.literal(BUNDLED_PLUGINS_FORMAT),
    plugins: z.array(bundledPluginSchema),
  })
  .refine(
    ({ plugins }) => new Set(plugins.map((plugin) => plugin.id)).size === plugins.length,
    '同一个插件 id 写了两次',
  );

/** 出厂清单。 */
export type BundledPlugins = z.output<typeof bundledPluginsSchema>;
