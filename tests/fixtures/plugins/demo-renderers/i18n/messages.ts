import { defineMessages } from '@openatelier/sdk';

/** 示例第三方渲染器的界面文案。 */
export const messages = defineMessages({
  'zh-CN': {
    editTitle: '示例 diff：{file}',
    questionTitle: '示例提问：{question}',
    answerYes: '回答「是」',
    insertTemplate: '插入模板',
    template: '请按下面的模板回答：',
  },
  en: {
    editTitle: 'Demo diff: {file}',
    questionTitle: 'Demo question: {question}',
    answerYes: 'Answer “yes”',
    insertTemplate: 'Insert template',
    template: 'Please answer with this template:',
  },
});
