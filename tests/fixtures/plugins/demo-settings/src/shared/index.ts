import { defineConfig, z } from '@openatelier/sdk';

/** 用户能手改和同步的设置；只由 host 在插件启用时登记。 */
export const config = defineConfig({
  category: 'alice.demo-settings',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});
