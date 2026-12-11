import { hostIdSchema, z } from '@openatelier/sdk';

/** 打开一个文件的场景：目录树发出，看文件的卡接。 */
export const FILE_SCENE = 'openatelier.files/file';

/** 打开一个文件时给的目标，也是看文件的页签参数：哪台电脑上的哪个文件，和它的名字（host 给的，界面不自己拆路径）。 */
export const fileTargetSchema = z.object({
  hostId: hostIdSchema,
  path: z.string().min(1),
  name: z.string().min(1),
});

/** 打开一个文件时给的目标，见 {@link fileTargetSchema}。 */
export type FileTarget = z.output<typeof fileTargetSchema>;
