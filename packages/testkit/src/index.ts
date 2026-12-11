// 页面注册表里的一条（client-core 的测试帮手）：插件自己的测试只能 import testkit，从这里转出去
export { testRegistryEntryOf } from '@openatelier/client-core';
export { commandRisksOf } from './command-risks.ts';
export { createTestChatRenderers, type TestChatRenderers } from './chat-renderers.ts';
export {
  installTestPlugins,
  type TestPages,
  type TestPlugin,
  type TestPluginModule,
} from './test-plugins.ts';
export { createMemoryConfig, type MemoryConfig, type MemoryConfigUpdate } from './memory-config.ts';
export { createMemoryState, type MemoryState } from './memory-state.ts';
export { createRecordingOpen, type RecordingOpen } from './recording-open.ts';
export { createRecordingFilePicker, type RecordingFilePicker } from './recording-file-picker.ts';
export { emptyConversationOf, QUIET_AGENT_FIELDS } from './test-conversations.ts';
export type {
  TestHook,
  TestHostsHook,
  TestOverlaysHook,
  TestStorageHook,
  TestTabSnapshot,
} from './test-hook.ts';
export {
  createTestAppearance,
  createTestTheme,
  type TestAppearance,
  type TestAppearanceOptions,
} from './test-appearance.ts';
export { createTestModel, type TestServices } from './test-model.ts';
export {
  createFakeFileService,
  FAKE_ICONS,
  manyFiles,
  type FakeEntrySpec,
  type FakeFileService,
  type FakeFileServiceOptions,
  type FakeFsCall,
  type FakeTag,
} from './fake-file-service.ts';
export { createFakeService, type FakeService, type FakeServiceOptions } from './fake-service.ts';

export { createRecordingClipboard, type RecordingClipboard } from './recording-clipboard.ts';
