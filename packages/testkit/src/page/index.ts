// 系统插件的单测夹具（需求 0284）：在浏览器单测里起一个内核页面，把插件当系统插件装进去。要碰页面 DOM、要起整个工作台，所以不进包的
// 主入口（插件模型的测试也导入主入口，模型走核心类型检查面，那里没有 DOM）
export {
  startTestPage,
  type TestPage,
  type TestPageOptions,
  type TestPagePlugin,
} from './test-page.ts';
// 量设置面板躲没躲开浮岛、红绿灯，摆浮岛停的位置（需求 0269：设置的测试从壳子搬进插件）
export { coveredCornersOf, shellPrefKey, stubDesktopWindow } from '@openatelier/workbench/testing';
// 软件更新的假入口（需求 0291）：侧边栏、设置的单测经 `startTestPage({ appUpdate })` 交给内核，摆状态、看调了什么；装、退回
// 要亲手点，用 asUserGesture 明说哪一段算
export {
  asUserGesture,
  createFakeAppUpdate,
  type FakeAppUpdate,
} from '@openatelier/workbench/testing';
