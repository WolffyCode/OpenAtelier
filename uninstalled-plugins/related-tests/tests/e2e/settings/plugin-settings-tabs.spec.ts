// 插件登记的设置页签（需求 0048、0111）：设置夹具只有前端部分，要由本机 host 发给页面、经 host 停用；第 2 版的夹具打包
// （packPluginFixture，K6）之前前端部分只能编进测试构建，编进去就不归 host 管了，所以这几条在待改造名单里（需求 0242），
// K6 改写后移出
import { expect, test } from '@playwright/test';
import type { HostProcess } from '@openatelier/testkit/node';
import { CARD_GAP, WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { HOST_START_TIMEOUT_MS } from './settings-host.ts';
import { startPluginsHost } from './plugins-host.ts';
import { openConnectedSettings } from './settings-page.ts';

test.use({ locale: 'zh-CN' });

// 往右开五张以后整排比窗口宽得多，第一张卡该一直在原处
const DEEP_PATH = ['B', 'C', 'A', 'B'] as const;

test.describe('设置（需求 0048）', () => {
  // 设置夹具页签插件要经本机 host 启用、停用（需求 0111）：接上测试 host，手改 config/plugins.json
  test.describe('插件登记的设置页签', () => {
    let pluginsHost: HostProcess;

    test.beforeEach(async () => {
      test.setTimeout(HOST_START_TIMEOUT_MS * 2);
      pluginsHost = await startPluginsHost();
    });

    test.afterEach(async () => {
      await pluginsHost.stop();
    });

    test('装上一个登记了设置的插件：三种页签都照写的摆；停用就没了，正看着的回到「通用」', async ({
      page,
    }) => {
      const settings = await openConnectedSettings(page, pluginsHost);
      await settings.enableFixtureTabs(pluginsHost);
      await expect(settings.tabs.getByRole('button')).toHaveText([
        '通用',
        '外观',
        '快捷键',
        '插件',
        '自己摆',
        '往右开',
        '一张卡',
      ]);
      for (const title of ['自己摆', '往右开', '一张卡']) {
        await expect(settings.tab(title).locator('xpath=preceding-sibling::h2[1]')).toHaveText(
          '组件',
        );
      }
      await settings.selectTab('一张卡');
      const toggle = settings.card('一张卡').getByRole('switch', { name: '测试开关' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await toggle.click(WITHOUT_SCROLLING);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');

      await settings.selectTab('自己摆');
      await settings.settled();
      expect(await settings.cardTitles()).toEqual(['左边', '右上', '右下']);
      const left = await settings.workbench.boxOf(settings.card('左边'));
      const top = await settings.workbench.boxOf(settings.card('右上'));
      const bottom = await settings.workbench.boxOf(settings.card('右下'));
      expect(top.x).toBeCloseTo(left.x + left.width + CARD_GAP, 0);
      expect(bottom.x).toBe(top.x);
      expect(bottom.y).toBeCloseTo(top.y + top.height + CARD_GAP, 0);

      // 一张卡的视图出错，只有那一张提示
      await settings
        .card('右下')
        .getByRole('button', { name: '弄坏这张卡' })
        .click(WITHOUT_SCROLLING);
      await expect(settings.card('右下').getByRole('alert')).toContainText('内容出错了');
      await expect(settings.card('右上').getByRole('switch')).toBeVisible();

      await settings.disableFixtureTabs(pluginsHost);
      await expect(settings.tabs.getByRole('button')).toHaveText([
        '通用',
        '外观',
        '快捷键',
        '插件',
      ]);
      await expect(settings.tab('通用')).toHaveAttribute('aria-current', 'true');
      expect(await settings.cardTitles()).toEqual(['通用']);
    });

    test('往右开五张：最后一张露全、右边留出间距，第一张钉在左边；Esc 一张张收，收完离开', async ({
      page,
    }) => {
      const settings = await openConnectedSettings(page, pluginsHost);
      const { workbench } = settings;
      await settings.enableFixtureTabs(pluginsHost);
      await settings.selectTab('往右开');
      const navBefore = await workbench.boxOf(settings.tabs);
      let path = 'A';
      for (const item of DEEP_PATH) {
        await settings.openNext(path, item);
        path += item;
      }
      const region = await workbench.boxOf(settings.region);
      const last = await workbench.boxOf(settings.card(path));
      expect(region.x + region.width - (last.x + last.width)).toBeCloseTo(CARD_GAP, 0);
      expect(await workbench.boxOf(settings.tabs)).toEqual(navBefore);

      // 设置浮在面板里（需求 0219），面板最宽 1080：前面的卡滚到了左栏后面。像用户那样按住 Shift 横着滚回去（需求 0082），让「ABC」整张露出来
      const hidden = await workbench.boxOf(settings.card('ABC'));
      const nav = await workbench.boxOf(settings.tabs);
      await workbench.page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
      await page.keyboard.down('Shift');
      await workbench.page.mouse.wheel(hidden.x - (nav.x + nav.width + CARD_GAP), 0);
      await page.keyboard.up('Shift');
      await settings.settled();
      expect((await workbench.boxOf(settings.card('ABC'))).x).toBeGreaterThanOrEqual(
        nav.x + nav.width,
      );

      // 点前面卡里的另一项，后面的都换掉
      await settings
        .card('ABC')
        .getByRole('button', { name: 'C', exact: true })
        .click(WITHOUT_SCROLLING);
      await expect.poll(() => settings.cardTitles()).toEqual(['往右开', 'A', 'AB', 'ABC', 'ABCC']);
      for (const expected of [
        ['往右开', 'A', 'AB', 'ABC'],
        ['往右开', 'A', 'AB'],
        ['往右开', 'A'],
      ]) {
        await page.keyboard.press('Escape');
        await expect.poll(() => settings.cardTitles()).toEqual(expected);
      }
      await page.keyboard.press('Escape');
      await expect(settings.region).toHaveCount(0);
      await expect(workbench.canvasArea).toBeVisible();
    });
  });
});
