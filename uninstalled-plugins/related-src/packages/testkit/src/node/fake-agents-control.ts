import {
  agentIdSchema,
  agentSchema,
  backgroundWorkItemSchema,
  defineRpc,
  defineService,
  jsonValueSchema,
  serviceStatusSchema,
  subagentSchema,
  z,
} from '@openatelier/sdk';

/** 假 host 记下的一次方法调用：哪个服务的哪个方法，入参是什么。 */
export const fakeCallSchema = z.object({
  service: z.string(),
  method: z.string(),
  input: jsonValueSchema,
});

/** 假 host 记下的一次方法调用，见 {@link fakeCallSchema}。 */
export type FakeCall = z.output<typeof fakeCallSchema>;

/** 改一个对话时给的字段：除了 id 都能改，不给的不动。 */
export const agentPatchSchema = agentSchema.omit({ id: true }).partial();

/** 改一个对话时给的字段，见 {@link agentPatchSchema}。 */
export type AgentPatch = z.output<typeof agentPatchSchema>;

/** 假 host 上能被测试改可用状态的服务。 */
export const FAKE_SERVICES = ['agents', 'workspaces'] as const;

/**
 * 假 host 的控制服务：只装在假 host 上，测试经它摆对话、推状态、读调用记录。正式的 host 入口不装它。
 */
export const fakeAgentsControlContract = defineService('fakeAgentsControl', {
  version: '1.0',
  methods: {
    putAgent: defineRpc({
      input: z.object({ agent: agentSchema }),
      output: z.object({}),
      risk: 'privileged',
      describe: '放进一个对话（有同 id 的就换掉），推给订了列表的客户端',
    }),
    patchAgent: defineRpc({
      input: z.object({ agentId: agentIdSchema, patch: agentPatchSchema }),
      output: agentSchema,
      risk: 'privileged',
      describe: '改一个对话的几个字段，推给订了列表的客户端；没有这个对话回 NOT_FOUND',
    }),
    removeAgent: defineRpc({
      input: z.object({ agentId: agentIdSchema }),
      output: z.object({}),
      risk: 'privileged',
      describe: '删掉一个对话，推给订了列表的客户端',
    }),
    setBackgroundWork: defineRpc({
      input: z.object({ agentId: agentIdSchema, items: z.array(backgroundWorkItemSchema) }),
      output: z.object({}),
      risk: 'privileged',
      describe:
        '摆一个对话的后台任务（整份换掉），推给订了它的客户端，对话上的个数跟着变；没有这个对话回 NOT_FOUND',
    }),
    setSubagents: defineRpc({
      input: z.object({ agentId: agentIdSchema, items: z.array(subagentSchema) }),
      output: z.object({}),
      risk: 'privileged',
      describe:
        '摆一个对话的子 agent（整份换掉）：新增和变了的推 upsert，不在这一份里的推 remove；没有这个对话回 NOT_FOUND',
    }),
    setServiceStatus: defineRpc({
      input: z.object({ service: z.enum(FAKE_SERVICES), status: serviceStatusSchema }),
      output: z.object({}),
      risk: 'privileged',
      describe: '改对话服务或目录服务的可用状态，客户端经 host.status 看到',
    }),
    calls: defineRpc({
      input: z.object({}),
      output: z.object({ calls: z.array(fakeCallSchema) }),
      risk: 'read',
      describe: '对话服务、目录服务收到过的方法调用，按先后',
    }),
    clearCalls: defineRpc({
      input: z.object({}),
      output: z.object({}),
      risk: 'privileged',
      describe: '清空调用记录',
    }),
  },
  topics: {},
});
