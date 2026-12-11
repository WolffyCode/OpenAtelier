export { FAKE_PROVIDER_ID, fakeAgent } from './fake-agent.ts';
export {
  agentPatchSchema,
  FAKE_SERVICES,
  fakeAgentsControlContract,
  fakeCallSchema,
  type AgentPatch,
  type FakeCall,
} from './fake-agents-control.ts';
export {
  startFakeAgentsHost,
  type FakeAgentsControl,
  type FakeAgentsHost,
} from './fake-agents-host.ts';
export { fakeAgentsServices } from './fake-agents-services.ts';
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
export { RECORDED_SCRIPT, startRecordingHost, type RecordingHost } from './recording-host.ts';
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
  TEST_MARKET_APP_VERSION,
  TEST_SIGNING_KEY_PEM,
  testTrustEnvironmentOf,
} from './test-signing.ts';
export { startPluginMarket, type PluginMarket, type PublishedPackage } from './plugin-market.ts';
