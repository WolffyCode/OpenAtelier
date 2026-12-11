import { describe, expect, test } from 'vitest';
import {
  buildAnswerInput,
  isAnswered,
  parseQuestions,
  recommendedAnswers,
  toggleOption,
  type QuestionAnswers,
} from './question-form.ts';

const INPUT = {
  questions: [
    {
      question: '用哪个包管理器？',
      header: '包管理器',
      options: [{ label: 'pnpm', description: '快' }, { label: 'npm' }],
      multiSelect: false,
    },
    {
      question: '要哪些检查？',
      header: '检查',
      options: [{ label: 'lint' }, { label: '类型' }],
      multiSelect: true,
    },
  ],
};

describe('提问的表单', () => {
  test('读出问题、选项和是否多选；格式不认识时为 null', () => {
    const questions = parseQuestions(INPUT);

    expect(questions?.map((question) => question.isMultiSelect)).toEqual([false, true]);
    expect(questions?.[0]?.options).toEqual([
      { label: 'pnpm', name: 'pnpm', isRecommended: false, description: '快' },
      { label: 'npm', name: 'npm', isRecommended: false, description: null },
    ]);
    expect(parseQuestions(undefined)).toBeNull();
    expect(parseQuestions({ questions: [] })).toBeNull();
    expect(parseQuestions({ questions: [{ question: '缺选项' }] })).toBeNull();
    expect(
      parseQuestions({ questions: [{ question: '选项坏了', options: [{ name: 'x' }] }] }),
    ).toBeNull();
  });

  test('单选换成新的一项，多选加上或去掉；每个问题都答了才算答完', () => {
    const questions = parseQuestions(INPUT) ?? [];
    const [single, multiple] = questions;
    if (single === undefined || multiple === undefined) {
      throw new Error('两个问题都该读出来');
    }
    let answers: QuestionAnswers = { selected: {}, others: {} };
    answers = toggleOption(answers, single, { question: 0, option: 0 });
    answers = toggleOption(answers, single, { question: 0, option: 1 });
    expect(isAnswered(questions, answers)).toBe(false);
    answers = toggleOption(answers, multiple, { question: 1, option: 0 });
    answers = toggleOption(answers, multiple, { question: 1, option: 1 });
    answers = toggleOption(answers, multiple, { question: 1, option: 0 });

    expect(answers.selected).toEqual({ 0: [1], 1: [1] });
    expect(isAnswered(questions, answers)).toBe(true);
  });

  test('交回去的参数是原来的参数加上 answers：问题 → 选的项，自己写的接在后面', () => {
    const questions = parseQuestions(INPUT) ?? [];
    const answers = { selected: { 0: [0], 1: [0, 1] }, others: { 1: '  覆盖率 ' } };

    expect(buildAnswerInput(INPUT, questions, answers)).toEqual({
      ...INPUT,
      answers: { '用哪个包管理器？': 'pnpm', '要哪些检查？': 'lint, 类型, 覆盖率' },
    });
  });

  test('推荐的那项显示时去掉标记、先替用户选上，交回去还是原样；多选的不替', () => {
    const options = [{ label: 'npm' }, { label: 'pnpm (Recommended)' }];
    const questions = parseQuestions({
      questions: [
        { question: '单选', header: '', options, multiSelect: false },
        { question: '多选', header: '', options, multiSelect: true },
      ],
    });
    expect(questions?.[0]?.options[1]).toMatchObject({ name: 'pnpm', isRecommended: true });
    const answers = recommendedAnswers(questions ?? []);
    expect(answers.selected).toEqual({ 0: [1] });
    expect(buildAnswerInput({}, questions ?? [], answers).answers).toEqual({
      单选: 'pnpm (Recommended)',
      多选: '',
    });
  });
});
