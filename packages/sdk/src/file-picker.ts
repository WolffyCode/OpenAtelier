import { hostIdSchema } from '@openatelier/protocol';
import { z } from 'zod';
import { displayTextSchema } from './messages.ts';

const pathSchema = z.string().min(1);

/** 选择器的用法：选一个目录、选一个文件、选多个文件。 */
const pickModeSchema = z.enum(['directory', 'file', 'files']);

/** 选择器的用法，见 {@link pickModeSchema}。 */
export type PickMode = z.output<typeof pickModeSchema>;

/**
 * `ctx.filePicker.pick` 的入参，也是文件选择器弹层模型的 `params`。文字都是 `DisplayText`：调用方是模型，拿不到当前语言，
 * 由弹层的视图按当前语言显示。
 */
export const pickOptionsSchema = z.object({
  /** 先打开哪台电脑；用户能换到别的电脑（`lockHost` 时不能），以结果里的 `hostId` 为准。 */
  hostId: hostIdSchema,
  /** 只能在 `hostId` 这台上选。 */
  lockHost: z.boolean().optional(),
  mode: pickModeSchema,
  title: displayTextSchema,
  subtitle: displayTextSchema.optional(),
  /** 主按钮的名字。 */
  confirmLabel: displayTextSchema,
  /** 从哪个目录开始；同一个 `rememberKey` 在这台电脑上记过停在哪时，从记下的开始。都没有时是主目录。 */
  startPath: pathSchema.optional(),
  /** 同一种用法记住上次停在哪个目录（每台电脑分开记）。 */
  rememberKey: z.string().min(1).optional(),
  /** 按扩展名筛文件（不带点，不分大小写），第一个是默认；不合的文件看得见、选不了。选目录时不看它。 */
  filters: z
    .array(z.object({ label: displayTextSchema, extensions: z.array(z.string().min(1)) }))
    .optional(),
  /** 看得见、点得开、不能选的路径，以及为什么（比如「已在这棵树里」）。 */
  disabled: z
    .array(z.object({ hostId: hostIdSchema, path: pathSchema, reason: displayTextSchema }))
    .optional(),
  /** 能不能新建文件夹。 */
  allowCreateFolder: z.boolean().optional(),
});

/** `ctx.filePicker.pick` 的入参，见 {@link pickOptionsSchema}。 */
export type PickOptions = z.input<typeof pickOptionsSchema>;

/** 选好了：哪台电脑上的哪些路径。选目录、选一个文件时只有一个路径。 */
export const pickResultSchema = z.object({
  hostId: hostIdSchema,
  paths: z.array(pathSchema).min(1),
});

/** 选好了，见 {@link pickResultSchema}。 */
export type PickResult = z.output<typeof pickResultSchema>;

/**
 * 文件选择器：不弹系统的对话框，读的是 host 那台电脑的文件，所以 A 电脑上也能选 B 电脑的目录。
 * 文件选择器插件实现它，登记到 {@link FilePickerService}。
 */
export interface FilePicker {
  /**
   * 弹出选择器，等用户选好或者取消。取消（Esc、点取消、点遮罩）时兑现成 `null`。
   * @throws（Promise 失败）入参不合 {@link pickOptionsSchema}、已经有一个弹层开着时
   */
  pick(options: PickOptions): Promise<PickResult | null>;
}

/**
 * 文件选择 `ctx.filePicker`：外壳的核心服务，谁都能直接调 `pick`（页签的模型也一样，不用声明 inject）；
 * 真正弹出选择器的是文件选择器插件登记进来的实现。
 */
export interface FilePickerService extends FilePicker {
  /**
   * 交给登记了的实现。
   * @throws（Promise 失败）没有装文件选择器插件时，以及实现自己的错误
   */
  pick(options: PickOptions): Promise<PickResult | null>;
  /**
   * 登记文件选择器的实现；返回撤掉的函数。登记是调用方 fiber 上的副作用，插件卸掉时自动撤掉。
   * @throws 已经登记了一个实现时
   */
  register(implementation: FilePicker): () => Promise<void>;
}

declare module 'cordis' {
  interface Context {
    filePicker: FilePickerService;
  }
}
