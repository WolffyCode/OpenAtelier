import { defineModel, z, type Context } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { commandRisksOf } from './command-risks.ts';

const nothing = z.object({});

function spec(risk: 'read' | 'safe' | 'destructive' | 'privileged') {
  return {
    input: nothing,
    output: z.void(),
    describe: risk,
    visibility: 'internal',
    risk,
  } as const;
}

function done(): void {}

const riskyModel = defineModel({
  type: 'test.risks/every-level',
  params: z.object({}),
  commands: {
    look: spec('read'),
    move: spec('safe'),
    discard: spec('destructive'),
    runCode: spec('privileged'),
  },
  create(_ctx: Context, _params: Record<string, never>) {
    return {
      state: {},
      commands: { look: done, move: done, discard: done, runCode: done },
    };
  },
});

test('读出模型定义里每条命令的风险：命令名对风险，一条不多一条不少', () => {
  expect(commandRisksOf(riskyModel)).toEqual({
    look: 'read',
    move: 'safe',
    discard: 'destructive',
    runCode: 'privileged',
  });
});

test('结果的键就是这个模型的命令名：写错了编译不过', () => {
  const risks = commandRisksOf(riskyModel);
  expect(risks.look).toBe('read');
  // @ts-expect-error 模型里没有这条命令
  expect(risks.missing).toBeUndefined();
});
