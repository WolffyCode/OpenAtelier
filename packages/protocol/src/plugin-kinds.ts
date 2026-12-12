import { z } from 'zod';

/**
 * 插件的种类（需求 0238）：`system` 系统插件、`official` 官方插件、`personal` 个人插件。壳子按签名和清单算出来，
 * 不是插件自报；服务契约、扩展点的 `allow` 按它核。
 */
export const PLUGIN_KINDS = ['system', 'official', 'personal'] as const;

/** 插件的种类，见 {@link PLUGIN_KINDS}。 */
export type PluginKind = (typeof PLUGIN_KINDS)[number];

/** {@link PluginKind} 的 schema。 */
export const pluginKindSchema = z.enum(PLUGIN_KINDS);

/**
 * 一个装着的插件现在用的这一版从哪来：`market` 在线装、`local` 本地导入、`bundled` 安装包自带（第三版才有）、
 * `repo` 开发版里从仓库构建的（不进 installed.json）。
 */
export const PLUGIN_ORIGINS = ['market', 'local', 'bundled', 'repo'] as const;

/** 插件的来源，见 {@link PLUGIN_ORIGINS}。 */
export type PluginOrigin = (typeof PLUGIN_ORIGINS)[number];

/** {@link PluginOrigin} 的 schema。 */
export const pluginOriginSchema = z.enum(PLUGIN_ORIGINS);

/**
 * 保留的插件 id：内核自己的服务、口子写成 `openatelier.shell/<名字>`，源清单的 `id` 不能用它；推 `requires.plugins`、
 * 装的时候查依赖，碰到它一律当内核跳过；它名下的服务必须写 `allow`。
 */
export const RESERVED_PLUGIN_IDS: readonly string[] = ['openatelier.shell'];

/**
 * 我们自己发的插件的 id 前缀：系统插件的 id 必须以它开头；正式装时以它开头却没有我们的签名就拒（仓库插件例外，K2 的五关）。
 */
export const OFFICIAL_PLUGIN_ID_PREFIX = 'openatelier.';

/** 界面系统插件担的角色（需求 0265）：内核、host 的代码里只认角色名，哪个插件担哪个角色由 host 当数据下发。 */
export const UI_ROLES = ['canvas', 'sidebar', 'settings'] as const;

/** 界面系统插件担的角色，见 {@link UI_ROLES}。 */
export const uiRoleSchema = z.enum(UI_ROLES);

/** 界面系统插件担的角色，见 {@link UI_ROLES}。 */
export type UiRole = z.output<typeof uiRoleSchema>;
