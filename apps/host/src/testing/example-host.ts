// 契约测试起的 host 进程的入口：只挂示例服务，插件仓是空的；移进废纸篓的移进测试废纸篓
import { runHostProcess } from '../run-host.ts';
import { exampleServices } from './example-services.ts';
import { intoTestTrash } from './test-trash.ts';

await runHostProcess({ testServices: [exampleServices], trashOf: intoTestTrash });
