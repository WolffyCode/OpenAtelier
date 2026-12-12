import { defineConfig, z } from '@openatelier/sdk';

/** 模型写入和设置行展示共用的配置项名。 */
export const TOGGLE_KEY = 'isOn';

/** 用户能手改和同步的设置；只由 host 在插件启用时登记。 */
export const config = defineConfig({
  category: 'alice.config-toggle',
  scope: 'device',
  version: 1,
  schema: z.object({ [TOGGLE_KEY]: z.boolean().default(false) }),
});
