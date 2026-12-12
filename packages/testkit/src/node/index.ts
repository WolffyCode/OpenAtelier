export {
  startFakeGitHubReleases,
  type FakeAssetView,
  type FakeDownload,
  type FakeGitHubReleases,
  type FakeReleaseInput,
  type FakeReleaseView,
} from './fake-github-releases.ts';
export { type FakeAppBundleInput, writeFakeAppBundle } from './fake-app-bundle.ts';
export { fillDirectory } from './fill-directory.ts';
export {
  DEMO_CARD_V2,
  DEMO_CARD_PAGE_CRASH,
  DEMO_CARD_V3,
  DEMO_SERVICE_V2,
  DEMO_SERVICE_V3,
  RECORDING_VERSION,
} from './demo-versions.ts';
export {
  combineOverlays,
  CRASH_ON_IMPORT,
  placePluginFixture,
  removePluginHome,
  startHostWithPlugins,
  overlaidPluginCopy,
  packPluginFixture,
  PLUGIN_SOURCES,
  type PackedPlugin,
  type PlacedPluginRequest,
  type OverlayStep,
  type PluginFixtureRequest,
  type PluginOverlay,
} from './plugin-fixtures.ts';
export { prepareUiSystemPluginsForRun } from './ui-system-plugins.ts';
export { RECORDED_SCRIPT, startRecordingHost, type RecordingHost } from './recording-host.ts';
export {
  UI_ROLE_LABELS,
  uiRolePlugin,
  uiRolePluginId,
  type UiRoleBehaviour,
} from './ui-role-plugins.ts';
export {
  startHostProcess,
  HostStartError,
  type HostExit,
  type HostProcess,
  type HostProcessOptions,
} from './host-process.ts';
export {
  connectProtocolClient,
  frameOf,
  type ClosedSocket,
  type HelloReply,
  type ProtocolClient,
} from './protocol-client.ts';
export { startRelay, type Relay } from './relay.ts';
export { waitUntil } from './waiting.ts';
export {
  newTestSigningKey,
  TEST_SIGNING_KEY_PEM,
  TEST_SIGNING_PUBLIC_KEY,
  testTrustEnvironmentOf,
  type TestSigningKey,
} from './test-signing.ts';
export { startPluginMarket, type PluginMarket, type PublishedPackage } from './plugin-market.ts';
