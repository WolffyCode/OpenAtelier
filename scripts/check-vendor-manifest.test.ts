import { expect, test } from 'vitest';
import { findUnloggedVendorChanges } from './check-vendor-manifest.ts';

test('改 vendor 源码没记清单时报出来', () => {
  expect(findUnloggedVendorChanges(['vendor/cordis/core/src/fiber.ts', 'docs/testing.md'])).toEqual(
    ['vendor/cordis/core/src/fiber.ts'],
  );
});

test('同时改了清单就放行；只改 vendor 的配置文件不算改源码', () => {
  expect(
    findUnloggedVendorChanges(['vendor/cordis/core/src/fiber.ts', 'vendor/README.md']),
  ).toEqual([]);
  expect(findUnloggedVendorChanges(['vendor/cordis/core/tsconfig.json'])).toEqual([]);
});
