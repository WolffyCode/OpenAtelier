// 选择器记住的东西（需求 0116）：插件状态，存在本机 host 上，重开还在。只有前端半用，host 照样按 states 登记
import { defineState, fsSortSchema, z, type StateDefinition } from '@openatelier/sdk';

/** 左栏「最近使用」每台电脑最多列几个（界面设计第 3 节）。 */
export const RECENT_DIRECTORY_LIMIT = 5;

/** 内容区的三种看法：图标、列表、分栏。 */
export const pickerViewSchema = z.enum(['icons', 'list', 'columns']);

/** 拖出来的弹框大小：占窗口宽、高的比例（0～1），窗口变大变小时跟着变（需求 0220）。 */
export const pickerSizeSchema = z.object({
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
});

const directoryPathSchema = z.string().min(1);

const recentDirectorySchema = z.object({ path: directoryPathSchema, name: z.string() });

/** 每种用法（`rememberKey`）在每台电脑上停在哪个目录：hostId → 用法 → 目录。确认时记。 */
export const lastDirectories = defineState({
  name: 'last-directories',
  version: 1,
  schema: z.record(z.string(), z.record(z.string(), directoryPathSchema)).default({}),
});

/** 每台电脑最近选过的目录：hostId → 目录，最近的在前，同一个目录只留一次。 */
export const recentDirectories = defineState({
  name: 'recent-directories',
  version: 1,
  schema: z
    .record(z.string(), z.array(recentDirectorySchema).max(RECENT_DIRECTORY_LIMIT))
    .default({}),
});

// 照界面设计第 3 节：列表是默认的看法，按名称升序，不显示隐藏文件；大小 null 是默认大小（窗口的 70%）。
// 版本 2：大小从像素改成占窗口的比例（需求 0220），版本 1 存下的整份当没有
/** 全局一份的看法：图标、列表还是分栏，排序，显不显示隐藏文件，拖出来的弹框大小。 */
export const pickerPreferences = defineState({
  name: 'preferences',
  version: 2,
  schema: z
    .object({
      view: pickerViewSchema,
      order: fsSortSchema,
      shouldShowHidden: z.boolean(),
      size: pickerSizeSchema.nullable(),
    })
    .default({
      view: 'list',
      order: { by: 'name', dir: 'asc' },
      shouldShowHidden: false,
      size: null,
    }),
});

/** host 按它登记这个插件的状态。 */
export const states: readonly StateDefinition[] = [
  lastDirectories,
  recentDirectories,
  pickerPreferences,
];

/** 最近选过的一个目录：路径和显示的名字。 */
export type RecentDirectory = z.output<typeof recentDirectorySchema>;
/** 全局的看法，见 {@link pickerPreferences}。 */
export type PickerPreferences = z.output<typeof pickerPreferences.schema>;
/** 弹框的大小：占窗口宽、高的比例。 */
export type PickerSize = z.output<typeof pickerSizeSchema>;
/** 内容区的看法。 */
export type PickerView = z.output<typeof pickerViewSchema>;
