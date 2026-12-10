import { describe, expect, test } from 'vitest';
import {
  assertCanProvide,
  type ServiceProvider,
  ServiceNotOwnedError,
} from './service-ownership.ts';

/** 出厂清单里写了能提供 `provides` 这几个核心服务名的系统插件。 */
function bundledProvider(provides: readonly string[]): ServiceProvider {
  return {
    id: 'openatelier.engine',
    bundled: {
      id: 'openatelier.engine',
      role: 'system',
      update: 'with-app',
      provides: [...provides],
    },
  };
}

describe('谁能提供哪个服务（插件机制设计第 9.4 节）', () => {
  test.each(['host', 'fs', 'config', 'plugins', 'state', 'appUpdate'])(
    '%s 只有核心能提供：出厂清单里写了也不行',
    (service) => {
      expect(() => assertCanProvide(bundledProvider([service]), service)).toThrow(
        ServiceNotOwnedError,
      );
      expect(() => assertCanProvide(undefined, service)).not.toThrow();
    },
  );

  test('别的短名：出厂清单里写了的出厂插件能提供，没写的不能', () => {
    expect(() => assertCanProvide(bundledProvider(['agents']), 'agents')).not.toThrow();
    expect(() => assertCanProvide(bundledProvider([]), 'agents')).toThrow(ServiceNotOwnedError);
  });
});
