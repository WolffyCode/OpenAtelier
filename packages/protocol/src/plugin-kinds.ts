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
