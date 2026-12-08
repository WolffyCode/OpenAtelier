/**
 * agent对话框跟着外观走（需求 0135）：浅色主题下空对话这几样（全由 agent对话框自己画）没有写死的颜色；
 * 界面字号、内容字号一头最小一头最大时，空对话、活对话、长对话里的字都不被切。
 * 活对话里有对话内容显示插件画的消息和请求卡，整张卡的浅色残留等它也换成令牌以后由它的端到端一起查（需求 0139）。
 */
import { FONT_SIZE_LIMITS, LIGHT_THEME_ID } from '@openatelier/sdk';
import { connectHost, startChatBed, stopChatBed, type ChatBed } from '@openatelier/testkit/e2e';
import { expect, test } from '@playwright/test';
import { clippedTextsOf, expectAppearance, strayColorsOf } from '../appearance/token-probes.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import { visitDraftScenes, visitLiveScenes, visitLongScenes } from './chat-scenes.ts';

test.use({ locale: 'zh-CN' });
test.describe.configure({ mode: 'serial' });

const FONT_SIZE_EXTREMES = [
  { uiFontSize: FONT_SIZE_LIMITS.ui.min, contentFontSize: FONT_SIZE_LIMITS.content.max },
  { uiFontSize: FONT_SIZE_LIMITS.ui.max, contentFontSize: FONT_SIZE_LIMITS.content.min },
];

let bed: ChatBed;

test.beforeAll(async () => {
  bed = await startChatBed();
});

test.afterAll(async () => {
  await stopChatBed(bed);
});

test('浅色：空对话、选目录、选模型、＋、/、@ 的颜色都来自主题令牌，没有写死的残留', async ({
  page,
}) => {
  await writeConfigFile(bed.host, 'appearance', JSON.stringify({ theme: LIGHT_THEME_ID }));
  await connectHost(page, bed.host);
  await expectAppearance(page, { scheme: 'light', uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
  const findings: string[] = [];
  await visitDraftScenes(page, bed, async (scene, root) => {
    findings.push(...(await strayColorsOf(page, root)).map((finding) => `${scene}：${finding}`));
  });
  expect(findings).toEqual([]);
});

for (const sizes of FONT_SIZE_EXTREMES) {
  test(`界面字号 ${sizes.uiFontSize}、内容字号 ${sizes.contentFontSize}：agent对话框里的字都不被切`, async ({
    page,
  }) => {
    test.slow();
    await writeConfigFile(
      bed.host,
      'appearance',
      JSON.stringify({ theme: LIGHT_THEME_ID, ...sizes }),
    );
    await connectHost(page, bed.host);
    await expectAppearance(page, { scheme: 'light', uiFontSize: sizes.uiFontSize });
    const findings: string[] = [];
    const inspect = async (scene: string, root: string) => {
      findings.push(...(await clippedTextsOf(page, root)).map((finding) => `${scene}：${finding}`));
    };
    await visitDraftScenes(page, bed, inspect);
    await visitLiveScenes(page, bed, inspect);
    await visitLongScenes(page, bed, inspect);
    expect(findings).toEqual([]);
  });
}
