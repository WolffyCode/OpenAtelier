import type { CardTypeDefinition, ComponentDefinition } from '@openatelier/sdk';

// 对话树、对话卡各自把组件和卡片类型加进这两份清单，入口按清单登记

/** 这个插件登记的组件。 */
export const components: readonly ComponentDefinition[] = [];

/** 这个插件登记的卡片类型。 */
export const cardTypes: readonly CardTypeDefinition[] = [];
