import type { CommandSpec, CommandSpecs } from '@openatelier/sdk';

type Risk = CommandSpec['risk'];

/** 一个模型每条命令的风险：键是命令名。 */
type CommandRisks<Specs extends CommandSpecs> = { readonly [Name in keyof Specs]: Risk };

function hasEveryCommand<Specs extends CommandSpecs>(
  risks: Readonly<Record<string, Risk>>,
  commands: Specs,
): risks is CommandRisks<Specs> {
  return Object.keys(commands).every((name) => Object.hasOwn(risks, name));
}

/**
 * 读出一个模型定义里每条命令的风险，给插件的风险表测试整表比对用（需求 0122）：新加的命令没归类、风险改了都会红。
 * 风险按对应用里的东西有什么影响定，规矩见 `docs/plugins.md` 的「命令的风险」。
 */
export function commandRisksOf<Definition extends { readonly commands: CommandSpecs }>(
  definition: Definition,
): CommandRisks<Definition['commands']> {
  const commands: Definition['commands'] = definition.commands;
  const risks: Readonly<Record<string, Risk>> = Object.fromEntries(
    Object.entries(commands).map(([name, command]) => [name, command.risk]),
  );
  if (!hasEveryCommand(risks, commands)) {
    throw new Error('命令的风险没读全');
  }
  return risks;
}
