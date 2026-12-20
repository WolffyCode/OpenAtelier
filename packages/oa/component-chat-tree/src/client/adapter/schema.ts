/** Durable preferences for one directory tab. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Id, TreeKey, ProjectId, TreeState } from '@openatelier/chat-tree-model'
import { z } from 'zod'

const session = z.string().min(1).transform(value => brandString<Id>(value))
const project = z.string().min(1).transform(value => brandString<ProjectId>(value))
const key = z.string().min(1).transform(value => brandString<TreeKey>(value))

/** The directory owns only its project selection, layout and display preferences. */
export const treeStateSchema: z.ZodType<TreeState> = z.strictObject({
  projects: z.array(project),
  collapsed: z.array(key),
  expandedNodes: z.array(session),
  manual: z.array(z.strictObject({ project: project.nullable(), ids: z.array(session) })),
  preferences: z.strictObject({
    group: z.enum(['location', 'status']),
    sort: z.enum(['prompt', 'created', 'manual']),
    showTime: z.boolean(),
    showProject: z.boolean(),
    filter: z.array(project.nullable()),
  }),
})
