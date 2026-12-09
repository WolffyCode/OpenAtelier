import { pasteTestAppearance } from './dom/test-appearance-style.ts';

// 浏览器里跑的组件测试都先贴上默认外观（需求 0103）。颜色、字号这些令牌由页面的外观运行时贴，不在 theme.css 里；
// 组件测试不起整个页面，就在这里贴一份默认的：深色，界面 14、内容 14、代码 12，跟第一次打开看到的一样
pasteTestAppearance();
