// 契约测试起的 host 进程的入口：只挂示例服务，插件仓是空的。内部引擎起一次要好几秒，它自己的行为在引擎契约测试里测
import { runHostProcess } from '../run-host.ts';
import { exampleServices } from './example-services.ts';

await runHostProcess({ testServices: [exampleServices] });
