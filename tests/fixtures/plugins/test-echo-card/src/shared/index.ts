import { defineExtensionPoint, z } from '@openatelier/sdk';

/**
 * 回声卡的口子「回声卡上的徽章」（设计第 13.2 节）：只有静态字段，没有运行时部分。收谁、能不能顶替写在源清单里，
 * 这里只给条目的形状，打包时读成 JSON Schema。
 */
export const badgesPoint = defineExtensionPoint('openatelier.test-echo-card/badges', {
  version: '1.0',
  entry: z.object({ id: z.string(), label: z.string() }),
});

/** 「回声卡上的徽章」的契约类型。 */
export type BadgesPoint = typeof badgesPoint;
