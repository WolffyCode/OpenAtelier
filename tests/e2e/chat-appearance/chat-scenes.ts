/**
 * agent对话框的几组样子（需求 0135）：一个个摆出来，每摆好一个调一次 `inspect(场景名, 只查这张卡的选择器)`。
 * 外观的端到端拿它们查写死的颜色、被切的字；对话内容显示的端到端在同一个目录里也拿去查整张卡（需求 0139）。
 * 每组都新开卡、不关：一条用例只调一组，连着调页面上会有两个输入框。
 */
import {
  approveOnce,
  cardRoot,
  chatDock,
  createCard,
  modelSegment,
  openChat,
  startConversation,
  typeAndSend,
  WITHOUT_SCROLLING,
  type ChatBed,
} from '@openatelier/testkit/e2e';
import { FONT_SIZE_LIMITS } from '@openatelier/sdk';
import { expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';

/** 摆好一个样子后调它：场景名，和只查这张卡用的选择器。 */
export type Inspect = (scene: string, root: string) => Promise<void>;

/** 查切字用的两组字号：界面最小、内容最大，和反过来。 */
export const FONT_SIZE_EXTREMES = [
  { uiFontSize: FONT_SIZE_LIMITS.ui.min, contentFontSize: FONT_SIZE_LIMITS.content.max },
  { uiFontSize: FONT_SIZE_LIMITS.ui.max, contentFontSize: FONT_SIZE_LIMITS.content.min },
] as const;

const TREE = 'openatelier.agent-tree/tree';
const TREE_SIZE = { w: 6, h: 18 };
const PLACE_PICKER = '在哪台电脑的哪个目录';
const AGENT_PICKER = '模型和强度';
const ATTACH = '附件';
const SUGGEST_TRIGGERS = ['/', '@'];
const LONG_ROUNDS = 3;
const LONG_REPEAT = 30;
/** 同一套测试台里第几次摆活对话：每次写一个新文件，CLI 写已有的文件要先读过、不会来要批准。 */
let liveVisits = 0;

/** 空对话：从树上开一个新对话，看大标题和输入区，再打开选目录、选模型、＋、/、@ 这几个弹出来的。 */
export async function visitDraftScenes(page: Page, bed: ChatBed, inspect: Inspect): Promise<void> {
  const tree = await createCard(page, { kind: 'content', component: TREE, params: {} }, TREE_SIZE);
  await page
    .locator(cardRoot(tree.cardId))
    .getByRole('button', { name: '新对话', exact: true })
    .first()
    .click(WITHOUT_SCROLLING);
  const heading = page.getByRole('heading', { name: '要做点什么？' });
  await expect(heading).toBeVisible();
  const cardId = await page
    .locator('[data-card-id]')
    .filter({ has: heading })
    .getAttribute('data-card-id');
  const root = cardRoot(cardId ?? '');
  await inspect('空对话', root);

  await page.getByRole('group', { name: PLACE_PICKER }).getByTitle('目录').click(WITHOUT_SCROLLING);
  const folder = page
    .getByRole('dialog', { name: PLACE_PICKER })
    .getByRole('menuitemradio', { name: bed.workspace.name });
  await expect(folder).toBeVisible();
  await inspect('选电脑和目录', root);
  await folder.click(WITHOUT_SCROLLING);

  await expect(modelSegment(page, '模型')).toBeVisible();
  await modelSegment(page, '模型').click(WITHOUT_SCROLLING);
  await expect(page.getByRole('dialog', { name: AGENT_PICKER })).toBeVisible();
  await inspect('选模型', root);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: ATTACH }).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('dialog', { name: ATTACH })).toBeVisible();
  await inspect('＋ 菜单', root);
  await page.keyboard.press('Escape');

  await new WorkbenchPage(page).focusWithoutScrolling(
    page.getByRole('textbox', { name: '说说要做什么' }),
  );
  for (const trigger of SUGGEST_TRIGGERS) {
    await page.keyboard.type(trigger);
    await expect(page.getByRole('option').first()).toBeVisible();
    await inspect(`打 ${trigger} 的菜单`, root);
    await page.keyboard.press('Backspace');
  }
}

/** 活对话：回完一轮的样子；在跑时排一条、停下后挂起；要批准写文件，写完后的改动卡。 */
export async function visitLiveScenes(page: Page, bed: ChatBed, inspect: Inspect): Promise<void> {
  const { environment } = bed;
  liveVisits += 1;
  const fileName = `notes-${liveVisits}.md`;
  const conversation = await startConversation(bed, 'MARK_LOOK_A', 'the first answer');
  const root = cardRoot((await openChat(page, conversation)).cardId);
  await expect(page.getByText('the first answer')).toBeVisible();
  await expect(page.getByText(/工作了/u).first()).toBeVisible();
  await inspect('回完一轮', root);

  const held = environment.fakeModel.script({
    whenUserSays: 'MARK_LOOK_HOLD',
    reply: { kind: 'text', text: 'a reply that never finishes' },
    isHeld: true,
  });
  await typeAndSend(page, 'go MARK_LOOK_HOLD');
  await held.taken;
  // 模型收到请求时页面上可能还没变成「在跑」，等出了「停止」再排
  await expect(page.getByRole('button', { name: /停止/u }).first()).toBeVisible();
  await typeAndSend(page, 'queued after this turn', 'Control+Enter');
  await expect(page.getByText('排队的消息（1）· 这一轮跑完按顺序发')).toBeVisible();
  await inspect('在跑、排着一条', root);
  await page.keyboard.press('Escape');
  await expect(page.getByText('停止后暂停了，发一条消息就接着发')).toBeVisible();
  await inspect('停下后排队挂起', root);
  held.release();

  environment.fakeModel.script({
    whenUserSays: 'MARK_LOOK_WRITE',
    reply: {
      kind: 'tool-use',
      name: 'Write',
      input: { file_path: join(environment.projectDirectory, fileName), content: '# 笔记\n' },
    },
  });
  await typeAndSend(page, 'write MARK_LOOK_WRITE');
  await expect(chatDock(page)).toBeVisible();
  await inspect('要批准写文件', root);
  await approveOnce(page);
  await expect(page.getByText(fileName).last()).toBeVisible();
  await inspect('改了文件', root);
}

/** 长对话里第 `round` 轮的回复：够长，几轮下来要滚。 */
function longReplyOf(round: number): string {
  return `第 ${round} 轮的回复。\n\n${'这一轮说了很多。'.repeat(LONG_REPEAT)}`;
}

/** 长对话：几轮长回复，滚到上面，出「回到最新」。 */
export async function visitLongScenes(page: Page, bed: ChatBed, inspect: Inspect): Promise<void> {
  const conversation = await startConversation(bed, 'MARK_LONG0', longReplyOf(0));
  const root = cardRoot((await openChat(page, conversation)).cardId);
  await expect(page.getByText('第 0 轮的回复')).toBeVisible();
  for (let round = 1; round <= LONG_ROUNDS; round += 1) {
    bed.environment.fakeModel.script({
      whenUserSays: `MARK_LONG${round}`,
      reply: { kind: 'text', text: longReplyOf(round) },
    });
    await typeAndSend(page, `第 ${round} 个问题 MARK_LONG${round}`);
    await expect(page.getByText(`第 ${round} 轮的回复`)).toBeVisible();
  }
  await page.getByTestId('chat-timeline').evaluate((timeline) => {
    timeline.scrollTop = 0;
  });
  await expect(page.getByRole('button', { name: '回到最新' })).toBeVisible();
  await inspect('滚到上面', root);
}
