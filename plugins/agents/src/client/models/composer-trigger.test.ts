import { expect, test } from 'vitest';
import { composerTriggerOf, withCommand, withFile } from './composer-trigger.ts';

function triggerIn(textWithCursor: string) {
  const cursor = textWithCursor.indexOf('|');
  const text = textWithCursor.replace('|', '');
  return { text, trigger: composerTriggerOf(text, cursor) };
}

test('@：开头、空格后、中文后都行；邮箱不算；打了空格就结束', () => {
  expect(triggerIn('@src/a|').trigger).toMatchObject({ kind: 'file', start: 0, query: 'src/a' });
  expect(triggerIn('看看@ap| 再说').trigger).toMatchObject({ kind: 'file', start: 2, query: 'ap' });
  expect(triggerIn('me@ap|').trigger).toBeNull();
  expect(triggerIn('@src 好|').trigger).toBeNull();
  expect(triggerIn('a@b 和 @c|').trigger).toMatchObject({ start: 6, query: 'c' });
});

test('/：开头或空白后才算；路径里的斜杠不算；知道是不是在最开头', () => {
  expect(triggerIn('/rev|').trigger).toMatchObject({
    kind: 'command',
    isAtStart: true,
    query: 'rev',
  });
  expect(triggerIn('用 /rev|').trigger).toMatchObject({ kind: 'command', isAtStart: false });
  expect(triggerIn('src/rev|').trigger).toBeNull();
  expect(triggerIn('/a/b|').trigger).toBeNull();
  expect(triggerIn('/review 改|').trigger).toBeNull();
  expect(triggerIn('|/rev').trigger).toBeNull();
});

test('选了文件：连 @ 换成带引号的路径，光标在它后面', () => {
  const { text, trigger } = triggerIn('看 @ap| 再说');
  if (trigger === null) {
    throw new Error('没认出来');
  }
  const path = 'src/my app.ts';
  expect(withFile(text, trigger, path)).toEqual({ text: '看 "src/my app.ts" 再说', cursor: 17 });
});

test('选了命令：在末尾带一个空格，后面有字不带', () => {
  const last = triggerIn('/re|');
  const middle = triggerIn('/re| 看看');
  if (last.trigger === null || middle.trigger === null) {
    throw new Error('没认出来');
  }
  expect(withCommand(last.text, last.trigger, 'review')).toEqual({ text: '/review ', cursor: 8 });
  expect(withCommand(middle.text, middle.trigger, 'review').text).toBe('/review 看看');
});
