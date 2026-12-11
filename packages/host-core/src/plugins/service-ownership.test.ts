import { describe, expect, test } from 'vitest';
import { assertCanProvide, ServiceNotOwnedError } from './service-ownership.ts';

const PLUGIN_ID = 'openatelier.demo-service';

describe('谁能提供哪个服务（设计第 5.2 节，需求 0242）', () => {
  test('插件只能提供自己名下的服务', () => {
    expect(() => assertCanProvide(PLUGIN_ID, `${PLUGIN_ID}/ticker`)).not.toThrow();
  });

  test.each(['host', 'agents', 'openatelier.shell/plugins', 'openatelier.engine/agents'])(
    '%s 不在它名下：拒，带上服务名',
    (service) => {
      expect(() => assertCanProvide(PLUGIN_ID, service)).toThrow(ServiceNotOwnedError);
    },
  );

  test('核心自己什么都能提供', () => {
    expect(() => assertCanProvide(undefined, 'host')).not.toThrow();
    expect(() => assertCanProvide(undefined, 'openatelier.shell/plugins')).not.toThrow();
  });
});
