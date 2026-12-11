/**
 * 发版工作流结构单测用的读法（需求 0184、0228）：按结构读 `.github/workflows/` 下的一个工作流，取 job、步骤、机密
 * 挂在哪。真实的工作流只在 GitHub 上跑，本机跑不了，所以「改错了就出事」的地方按结构核。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { REPOSITORY_ROOT } from '../pipeline-environment.ts';

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly if?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly 'runs-on': string;
  readonly 'timeout-minutes'?: number;
  readonly environment?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly concurrency?: { readonly group: string; readonly 'cancel-in-progress': boolean };
  readonly env?: Readonly<Record<string, string>>;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly strategy?: Readonly<Record<string, unknown>>;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, string>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly concurrency?: unknown;
  readonly jobs: Readonly<Record<string, Job>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只核最外层的形状；里面每一处由下面的测试逐条核，核不上测试就红。 */
function isWorkflow(value: unknown): value is Workflow {
  if (!isRecord(value) || !isRecord(value.on) || !isRecord(value.jobs)) {
    return false;
  }
  return Object.values(value.jobs).every(
    (current) => isRecord(current) && Array.isArray(current.steps),
  );
}

/** 读出来的一个工作流，带着按名字取 job、步骤的帮手。 */
export interface WorkflowFile {
  readonly workflow: Workflow;
  readonly job: (name: string) => Job;
  readonly checkoutOf: (jobName: string) => Step;
  readonly stepNamed: (jobName: string, name: string) => Step;
  /** 每一处用到机密的地方：「<job>「<步骤>」：<机密名>」，job 级的记成「<job> job」。 */
  readonly secretUses: () => string[];
  /** 没钉到提交号的第三方 action。 */
  readonly unpinnedActions: () => string[];
}

/**
 * @throws 文件不在、不是工作流的样子时
 */
export function readWorkflow(file: string): WorkflowFile {
  const parsed: unknown = parse(
    readFileSync(join(REPOSITORY_ROOT, '.github/workflows', file), 'utf8'),
  );
  if (!isWorkflow(parsed)) {
    throw new Error(`${file} 不是工作流的样子`);
  }
  const workflow = parsed;
  const job = (name: string): Job => jobOf(workflow, name);
  const stepWhere = (jobName: string, isWanted: (step: Step) => boolean, what: string): Step => {
    const found = job(jobName).steps.find(isWanted);
    if (found === undefined) {
      throw new Error(`${jobName} 里没有${what}`);
    }
    return found;
  };
  return {
    workflow,
    job,
    checkoutOf: (jobName) =>
      stepWhere(jobName, (step) => step.uses?.startsWith('actions/checkout@') === true, 'checkout'),
    stepNamed: (jobName, name) =>
      stepWhere(jobName, (step) => step.name === name, `「${name}」这一步`),
    secretUses: () => secretUsesIn(workflow),
    unpinnedActions: () =>
      Object.values(workflow.jobs)
        .flatMap((current) => current.steps)
        .flatMap((step) => (step.uses === undefined ? [] : [step.uses]))
        .filter((uses) => !PINNED_ACTION.test(uses)),
  };
}

const PINNED_ACTION = /@[0-9a-f]{40}$/;

function jobOf(workflow: Workflow, name: string): Job {
  const found = workflow.jobs[name];
  if (found === undefined) {
    throw new Error(`工作流里没有 ${name} 这个 job`);
  }
  return found;
}

const SECRET_REFERENCE = /secrets\.(?<name>[A-Za-z0-9_]+)/g;

function secretUsesIn(workflow: Workflow): string[] {
  const uses: string[] = [];
  const collect = (where: string, value: unknown) => {
    for (const match of JSON.stringify(value ?? null).matchAll(SECRET_REFERENCE)) {
      uses.push(`${where}：${match.groups?.name ?? ''}`);
    }
  };
  collect('顶层', { env: workflow.env, on: workflow.on });
  for (const [jobName, current] of Object.entries(workflow.jobs)) {
    const { steps, ...jobLevel } = current;
    collect(`${jobName} job`, jobLevel);
    for (const step of steps) {
      collect(`${jobName}「${step.name ?? step.uses ?? ''}」`, step);
    }
  }
  return uses;
}
