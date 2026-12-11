import { contractVersionSchema, isExtensionPointName, type PluginId } from '@openatelier/protocol';
import type { z } from 'zod';

/**
 * 一个扩展点的契约（需求 0238）：开口子的一方发布它，贡献方和读的一方引用它的类型。`entry` 是条目静态字段的 schema，
 * 打包时读成 JSON Schema 写进产物清单；`Runtime` 只在类型上，是贡献方运行时登记的那部分（函数、组件）。
 */
export interface ExtensionPointContract<
  Name extends string = string,
  Entry extends z.ZodType = z.ZodType,
  Runtime = unknown,
> {
  readonly name: Name;
  readonly version: string;
  readonly entry: Entry;
  /** 只给类型推导用，运行时没有这一项。 */
  readonly runtimeType?: Runtime;
}

/** 扩展点条目的静态字段。 */
export type EntryOf<Point extends ExtensionPointContract> = z.output<Point['entry']>;

/** 扩展点条目运行时登记的部分。 */
export type RuntimeOf<Point extends ExtensionPointContract> = NonNullable<Point['runtimeType']>;

/**
 * 声明一个扩展点。名字跟服务名同一条规则：`<插件 id>/<短名>`，短名用短横线写法。
 * @throws 名字或版本不合写法时
 */
export function defineExtensionPoint<
  Name extends string,
  Entry extends z.ZodType,
  Runtime = unknown,
>(
  name: Name,
  parts: { readonly version: string; readonly entry: Entry },
): ExtensionPointContract<Name, Entry, Runtime> {
  if (!isExtensionPointName(name)) {
    throw new Error(
      `扩展点名 ${name} 要写成 <插件 id>/<短名>，短名用短横线写法（比如 openatelier.canvas/canvas-modes）`,
    );
  }
  if (!contractVersionSchema.safeParse(parts.version).success) {
    throw new Error(`扩展点 ${name} 的版本 ${parts.version} 要写成 大.小，比如 1.0`);
  }
  return { name, version: parts.version, entry: parts.entry };
}

/** 读口子时的一条：静态字段、归谁、贡献方是不是已经触发、运行时部分登记了。 */
export interface ExtensionItem<Entry> {
  readonly entry: Entry;
  readonly owner: PluginId;
  readonly isLoaded: boolean;
}

/** 读一个口子：列条目、只叫醒一条的贡献方、叫醒全部、有增减时通知。 */
export interface ExtensionPointReader<Entry, Runtime> {
  items(): readonly ExtensionItem<Entry>[];
  /** 只叫醒这一条的贡献方，等它登记完，回这一条的运行时部分；没有这一条回 undefined。 */
  load(entryId: string): Promise<(Entry & Runtime) | undefined>;
  /** 叫醒全部贡献方（少用）。 */
  activate(): Promise<void>;
  subscribe(listener: () => void): () => void;
}
