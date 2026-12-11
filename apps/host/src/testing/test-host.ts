// testkit 的 startHostProcess 不指定入口时起的 host（需求 0254）：什么都不多挂，只把移进废纸篓换成数据目录旁边的临时目录，
// 不碰主人的废纸篓。开发入口 main.ts 只给 `pnpm dev` 和正式用
import { runHostProcess } from '../run-host.ts';
import { intoTestTrash } from './test-trash.ts';

await runHostProcess({ trashOf: intoTestTrash });
