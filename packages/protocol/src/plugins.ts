import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import { isPluginId } from './ids.ts';

/**
 * host 报给客户端的插件信息（需求 0107）。这里收的是线上的数据，按「只追加」写：会长的集合（状态、角色、诊断码）
 * 收字符串，客户端碰到不认识的值显示「未知（<值>）」，不让整帧解析失败；每项是普通的对象，不认识的字段丢掉。
 * 本机产出的取值表在 `sdk`（`PLUGIN_STATES`、`PluginRole`、`PLUGIN_DIAGNOSTIC_CODES`）。
 */

/** 插件 id 的 schema：`<作者>.<名字>`，见 {@link isPluginId}。 */
export const pluginIdSchema = z
  .string()
  .refine(isPluginId, '要写成 <作者>.<名字>，全小写、用短横线连词');

/** 给插件记的一条诊断：`code` 是诊断的种类，界面按它选文案、把 `params` 填进去。 */
export const pluginDiagnosticSchema = z.object({
  code: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

/** 一条诊断，见 {@link pluginDiagnosticSchema}。 */
export type PluginDiagnosticInfo = z.output<typeof pluginDiagnosticSchema>;

/**
 * 一台 host 上的一个插件：`version` 是完整版本号（清单读不出时是空串）；`role` 现在是 `system`、`builtin`、`third-party`；`state` 说的是
 * host 这边（没有后台半的插件启用着就是 `running`）；`contract` 是两半之间的契约级别，没有自己的契约就不写；
 * `components` 是清单里声明的组件；`failures` 是后台半连着失败了几次。
 */
export const pluginInfoSchema = z.object({
  id: pluginIdSchema,
  name: displayTextSchema,
  version: z.string(),
  role: z.string().min(1),
  state: z.string().min(1),
  contract: z.number().int().positive().optional(),
  hasClient: z.boolean(),
  hasHost: z.boolean(),
  components: z.array(z.object({ type: z.string().min(1) })),
  diagnostics: z.array(pluginDiagnosticSchema),
  failures: z.number().int().nonnegative(),
});

/** 一个插件的信息，见 {@link pluginInfoSchema}。 */
export type PluginInfo = z.output<typeof pluginInfoSchema>;

/** 这台 host 的插件接口级别：现在是第几级，还认的最老一级。 */
export const pluginApiSchema = z.object({
  level: z.number().int().positive(),
  min: z.number().int().positive(),
});

/** 插件接口级别，见 {@link pluginApiSchema}。 */
export type PluginApiLevels = z.output<typeof pluginApiSchema>;

const pluginListSchema = z.object({ plugins: z.array(pluginInfoSchema) });

/**
 * `plugins.installed` 的增量：`changed` 里是变了的插件的整条信息，按 `id` 换掉手里的；`removed` 是不在了的插件
 * （卸载做了以后才会有）。
 */
export const pluginChangesSchema = z.object({
  changed: z.array(pluginInfoSchema),
  removed: z.array(pluginIdSchema),
});

/** `plugins.installed` 的一条增量，见 {@link pluginChangesSchema}。 */
export type PluginChanges = z.output<typeof pluginChangesSchema>;

/**
 * host 的插件服务（核心服务，只有 host 自己能提供）。只追加方法和话题，不改已有的入参出参：以后的安装、更新、回滚、
 * 卸载加在这里。
 */
export const pluginsContract = defineService('plugins', {
  methods: {
    setEnabled: defineRpc({
      input: z.object({ id: pluginIdSchema, enabled: z.boolean() }),
      output: z.object({}),
      risk: 'privileged',
      describe:
        '启用或停用一个插件：写进 config/plugins.json 就返回，起停的结果经 installed 话题推。没有这个插件回 NOT_FOUND，系统插件不能停用回 CONFLICT',
    }),
    reload: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: z.object({}),
      risk: 'safe',
      describe:
        '清零失败次数，停掉再起这个插件的后台半；没有后台半的什么都不做。没有这个插件回 NOT_FOUND，停用着的回 CONFLICT',
    }),
  },
  topics: {
    installed: defineTopic({
      args: z.object({}),
      snapshot: pluginListSchema,
      event: pluginChangesSchema,
      sequence: 'host',
      describe: '这台 host 上的插件：开场是整份，之后每次变化推变了的那几个',
    }),
  },
});
