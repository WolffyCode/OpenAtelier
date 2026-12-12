// client-core、protocol 的测试帮手：插件自己的测试只能 import testkit，从这里转出去。页面注册表里的一条、假本机 host、连着假 host
// 的插件市场（设置的「界面插件」页测试用，需求 0269），插件列表和确认卡的样例
export {
  connectedPluginMarket,
  createTestLocalHost,
  testRegistryEntryOf,
} from '@openatelier/client-core/testing';
export {
  testAvailablePlugin,
  testConfirmCard,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
export { commandRisksOf } from './command-risks.ts';
export { installTestPlugins, type TestPlugin, type TestPluginModule } from './test-plugins.ts';
export { createMemoryConfig, type MemoryConfig, type MemoryConfigUpdate } from './memory-config.ts';
export { createMemoryState, type MemoryState } from './memory-state.ts';
export { createRecordingOpen, type RecordingOpen } from './recording-open.ts';
export type { TestHook, TestHostsHook, TestStorageHook, TestTabSnapshot } from './test-hook.ts';
export {
  createTestAppearance,
  createTestTheme,
  type TestAppearance,
  type TestAppearanceOptions,
} from './test-appearance.ts';
export { createTestModel, type TestServices } from './test-model.ts';
export { createFakeService, type FakeService, type FakeServiceOptions } from './fake-service.ts';

export { createRecordingClipboard, type RecordingClipboard } from './recording-clipboard.ts';
