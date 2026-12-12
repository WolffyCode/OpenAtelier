import { describe, expect, test } from 'vitest';
import { messages } from '../../../i18n/messages.ts';
import { pasteDoneText } from './file-actions.ts';

const text = messages.pick('zh-CN');
const counted = (message: string, count: number): string =>
  message.replace('{count}', String(count));

describe('粘贴做完说什么', () => {
  test('贴了几项就说贴了几项，不管中途有没有叫停', () => {
    expect(pasteDoneText(2, { isStopped: false, text, counted })).toBe('已粘贴 2 项');
    expect(pasteDoneText(1, { isStopped: true, text, counted })).toBe('已粘贴 1 项');
  });

  test('一项都没贴：剪切的贴回原来的目录时说它本来就在这儿', () => {
    expect(pasteDoneText(0, { isStopped: false, text, counted })).toBe('它本来就在这个目录里');
  });

  test('一项都没贴、是用户在重名框里点了停止：不说话', () => {
    expect(pasteDoneText(0, { isStopped: true, text, counted })).toBeUndefined();
  });
});
