/**
 * commit-msg 钩子：每次提交时检查提交信息的标题行。用法：node scripts/check-commit-messages.ts --message-file <文件>
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { COMMIT_TYPES, isValidSubject } from './lib/commit-message.ts';

const { values } = parseArgs({ options: { 'message-file': { type: 'string' } } });
const messageFile = values['message-file'];
if (messageFile === undefined) {
  console.error('用法：node scripts/check-commit-messages.ts --message-file <文件>');
  process.exit(1);
}
const subject = readFileSync(messageFile, 'utf8').split('\n')[0] ?? '';
if (!isValidSubject(subject)) {
  console.error(
    `提交信息要写成 <类型>: <描述>，类型是 ${COMMIT_TYPES.join('、')} 之一：${subject}`,
  );
  process.exit(1);
}
