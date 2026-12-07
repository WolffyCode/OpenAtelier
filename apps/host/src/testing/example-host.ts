// 契约测试起的 host 进程的入口：只装示例插件，不装出厂清单里的插件。内部引擎起一次要好几秒，
// 它自己的行为在引擎契约测试里测，装在 host 里的整条链路在无头验收里测
import { runHostProcess } from '../run-host.ts';
import { EXAMPLE_PLUGINS } from './example-hosts.ts';

await runHostProcess(async () => EXAMPLE_PLUGINS);
