/** Bundled skills in display order. Other directory names, including removed skills, remain recognizable. */
const skills = [
  'paseo', 'paseo-advisor', 'paseo-committee', 'paseo-handoff', 'paseo-help', 'paseo-plugin',
] as const

type SkillKey = `skill.${typeof skills[number]}.${'name' | 'description'}`

const zh: Record<SkillKey, string> = {
  'skill.paseo.name': '管 agent 和工作区',
  'skill.paseo.description': '教 agent 怎么开子 agent、设定时、管工作区',
  'skill.paseo-advisor.name': '请一个顾问',
  'skill.paseo-advisor.description': '另开一个 agent，听听它的意见',
  'skill.paseo-committee.name': '两个 agent 会诊',
  'skill.paseo-committee.description': '卡住的时候，让两个 agent 退一步找原因、出计划',
  'skill.paseo-handoff.name': '交接',
  'skill.paseo-handoff.description': '把手上的事连同来龙去脉，交给另一个 agent',
  'skill.paseo-help.name': '后台使用帮助',
  'skill.paseo-help.description': '答后台怎么用、怎么配、出错怎么查',
  'skill.paseo-plugin.name': '写后台插件',
  'skill.paseo-plugin.description': '给后台写插件用的，不是画布上的界面插件',
}

const en: Record<SkillKey, string> = {
  'skill.paseo.name': 'Manage agents and workspaces',
  'skill.paseo.description': 'Teach agents to start subagents, schedule tasks and manage workspaces.',
  'skill.paseo-advisor.name': 'Ask an advisor',
  'skill.paseo-advisor.description': 'Start another agent for a second opinion.',
  'skill.paseo-committee.name': 'Ask two agents',
  'skill.paseo-committee.description': 'When stuck, ask two agents to find the cause and suggest a plan.',
  'skill.paseo-handoff.name': 'Hand off work',
  'skill.paseo-handoff.description': 'Give another agent the task and the context behind it.',
  'skill.paseo-help.name': 'Backend help',
  'skill.paseo-help.description': 'Get help with using, configuring and troubleshooting the backend.',
  'skill.paseo-plugin.name': 'Write backend plugins',
  'skill.paseo-plugin.description': 'Build plugins for the backend, not the canvas interface.',
}

/** Locale entries for the host settings page. */
export const skillCopy = { zh, en }

/** @param available Directory names reported by the host.
 * @returns Known names in display order followed by other names in their original order.
 */
export function orderedSkills(available: readonly string[]): string[] {
  const others = new Set(available)
  const known = skills.filter(name => others.delete(name))
  return [...known, ...others]
}

/** @param name Skill directory name.
 * @param translate Host settings translator.
 * @returns A title and description for a known skill, or just its directory name.
 */
export function skillWords(name: string, translate: (key: SkillKey) => string) {
  const known = skills.find(id => id === name)
  if (!known) return { name }
  return { name: translate(`skill.${known}.name`), description: translate(`skill.${known}.description`) }
}
