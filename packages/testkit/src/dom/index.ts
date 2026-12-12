// 只在浏览器单测里用、要碰页面 DOM 的帮手（需求 0164）。不放进包的主入口：插件模型的测试也导入主入口，
// 模型走核心类型检查面，那里没有 DOM 的类型
export { pasteTestAppearance } from './test-appearance-style.ts';
export { preferReducedMotion } from './reduced-motion.ts';
