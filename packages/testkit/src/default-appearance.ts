import { appearanceStyleText, BUILT_IN_THEMES, resolveAppearance } from '@openatelier/client-core';
import { resolveConfig } from '@openatelier/config';
import { appearanceConfig } from '@openatelier/sdk';

// 浏览器里跑的组件测试都先贴上默认外观（需求 0103）。颜色、字号这些令牌由页面的外观运行时贴，不在 theme.css 里；
// 组件测试不起整个页面，就在这里贴一份默认的：深色，界面 16、内容 14、代码 14，跟第一次打开看到的一样。
// 用自己的标记，不跟页面上真的那个外观 <style> 混：测外观运行时的用例还要数那个有几个

const themes = new Map(BUILT_IN_THEMES.map((theme) => [theme.id, theme]));
const style = document.createElement('style');
style.setAttribute('data-openatelier-test-appearance', '');
style.textContent = appearanceStyleText(
  resolveAppearance({
    values: resolveConfig(appearanceConfig, {}),
    themeOf: (id) => themes.get(id),
    systemKind: 'dark',
    kindOf: () => undefined,
  }),
);
document.head.prepend(style);
