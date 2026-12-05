import { expect, test } from 'vitest';
import { buildEngineEnvironment, ENGINE_HOME_VARIABLE } from './engine-environment.ts';

test('删掉继承来的引擎变量和我们自己的变量，只加数据目录；其余原样留着', () => {
  const environment = buildEngineEnvironment(
    {
      HOME: '/tmp/fake-home',
      PATH: '/usr/bin',
      CLAUDE_CONFIG_DIR: '/claude',
      PASEO_HOME: '/someone/else',
      PASEO_LISTEN: '127.0.0.1:6767',
      PASEO_AGENT_ID: 'agent',
      OPENATELIER_HOME: '/oa',
      OPENATELIER_MACHINE_LOCK: '/lock',
      UNSET_VALUE: undefined,
    },
    '/oa/engine',
  );

  expect(environment).toEqual({
    HOME: '/tmp/fake-home',
    PATH: '/usr/bin',
    CLAUDE_CONFIG_DIR: '/claude',
    [ENGINE_HOME_VARIABLE]: '/oa/engine',
  });
});
