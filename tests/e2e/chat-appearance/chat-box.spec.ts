/**
 * agent对话框跟着外观走（需求 0135）：浅色主题下空对话这几样（全由 agent对话框自己画）没有写死的颜色；
 * 界面字号、内容字号一头最小一头最大时，空对话、活对话、长对话里的字都不被切。
 * 活对话里有对话内容显示插件画的消息和请求卡，整张卡的浅色残留等它也换成令牌以后由它的端到端一起查（需求 0139）。
 */
import { FONT_SIZE_LIMITS, LIGHT_THEME_ID } from '@openatelier/sdk';
import { connectHost, startChatBed, stopChatBed, type ChatBed } from '@openatelier/testkit/e2e';
import { expect, test, type Page } from '@playwright/test';
import { clippedTextsOf, expectAppearance, strayColorsOf } from '../appearance/token-probes.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import {
  FONT_SIZE_EXTREMES,
  visitDraftScenes,
  visitLiveScenes,
  visitLongScenes,
} from './chat-scenes.ts';

test.use({ locale: 'zh-CN' });
test.describe.configure({ mode: 'serial' });

const SCENE_SETS = [
  { name: '空对话', visit: visitDraftScenes },
  { name: '活对话', visit: visitLiveScenes },
  { name: '长对话', visit: visitLongScenes },
];

let bed: ChatBed;

test.beforeAll(async () => {
  bed = await startChatBed();
});

test.afterAll(async () => {
  await stopChatBed(bed);
});

/** 浅色主题、给定的字号，连上测试台的 host，等页面换好外观。 */
async function showLight(
  page: Page,
  sizes: { readonly uiFontSize: number; readonly contentFontSize?: number },
): Promise<void> {
  await writeConfigFile(
    bed.host,
    'appearance',
    JSON.stringify({ theme: LIGHT_THEME_ID, ...sizes }),
  );
  await connectHost(page, bed.host);
  await expectAppearance(page, { scheme: 'light', uiFontSize: sizes.uiFontSize });
}

test('浅色：空对话、选目录、选模型、＋、/、@ 的颜色都来自主题令牌，没有写死的残留', async ({
  page,
}) => {
  await showLight(page, { uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
  const findings: string[] = [];
  await visitDraftScenes(page, bed, async (scene, root) => {
    findings.push(...(await strayColorsOf(page, root)).map((finding) => `${scene}：${finding}`));
  });
  expect(findings).toEqual([]);
});

for (const sizes of FONT_SIZE_EXTREMES) {
  for (const sceneSet of SCENE_SETS) {
    test(`界面字号 ${sizes.uiFontSize}、内容字号 ${sizes.contentFontSize}：${sceneSet.name}里的字都不被切`, async ({
      page,
    }) => {
      test.slow();
      await showLight(page, sizes);
      const findings: string[] = [];
      await sceneSet.visit(page, bed, async (scene, root) => {
        findings.push(
          ...(await clippedTextsOf(page, root)).map((finding) => `${scene}：${finding}`),
        );
      });
      expect(findings).toEqual([]);
    });
  }
}
