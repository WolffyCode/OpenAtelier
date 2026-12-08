/**
 * 草稿的命令表记一阵：引擎没有现成的表，每问一次都要临时起一个 CLI 会话，要等好几秒。同样的选择再问，直接回记下的。
 */
import type { AgentCommand } from '@openatelier/sdk';

/** 记下的命令表多久内算新的：照内部引擎自己的客户端，10 分钟。 */
export const DRAFT_COMMANDS_FRESH_MS = 600_000;

interface CachedCommands {
  readonly commands: Promise<AgentCommand[]>;
  readonly askedAt: number;
}

/** 按键记命令表：同一个键 10 分钟内直接回上次的，正在问的那一次也共用；没问成的不记。 */
export class DraftCommandsCache {
  private readonly entries = new Map<string, CachedCommands>();

  /** 这个键记着新的就回它，不然用 `ask` 问一次记下来。 */
  get(key: string, ask: () => Promise<AgentCommand[]>): Promise<AgentCommand[]> {
    const now = Date.now();
    this.forgetStale(now);
    const cached = this.entries.get(key);
    if (cached !== undefined) {
      return cached.commands;
    }
    const commands = ask();
    this.entries.set(key, { commands, askedAt: now });
    // 错误照旧交给调用方；这里只把没问成的忘掉，下次重问
    commands.catch(() => this.forget(key, commands));
    return commands;
  }

  private forget(key: string, commands: Promise<AgentCommand[]>): void {
    if (this.entries.get(key)?.commands === commands) {
      this.entries.delete(key);
    }
  }

  private forgetStale(now: number): void {
    for (const [key, cached] of this.entries) {
      if (now - cached.askedAt >= DRAFT_COMMANDS_FRESH_MS) {
        this.entries.delete(key);
      }
    }
  }
}
