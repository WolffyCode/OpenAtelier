// 整次端到端运行开头打一次界面系统插件的包（需求 0266）：每台测试 host 都放进它们，签名钥匙和包清单经环境变量交给 worker
import { prepareUiSystemPluginsForRun } from '@openatelier/testkit/node';

export default prepareUiSystemPluginsForRun;
