import { APP_SHARED_MODULES, SHARED_MODULES } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  importMapOf,
  isSharedModule,
  overlappingModules,
  PAGE_SHARED_MODULES,
  sharedEntrySource,
  sharedFileNameOf,
  sharedModuleOfFileName,
} from './import-map.ts';

describe('共享模块和 import map（需求 0237）', () => {
  test('壳子提供插件能用的和只给壳子、sdk 的两层，一个不重', () => {
    expect(PAGE_SHARED_MODULES).toEqual([...SHARED_MODULES, ...APP_SHARED_MODULES]);
    expect(new Set(PAGE_SHARED_MODULES).size).toBe(PAGE_SHARED_MODULES.length);
  });

  test('只认整个说明符：子路径、别的包不算共享模块', () => {
    expect(isSharedModule('react/jsx-runtime')).toBe(true);
    expect(isSharedModule('@openatelier/protocol')).toBe(true);
    expect(isSharedModule('@openatelier/ui/theme.css')).toBe(false);
    expect(isSharedModule('react/jsx-runtime.js')).toBe(false);
    expect(isSharedModule('@openatelier/client-core')).toBe(false);
  });

  test('文件名去掉 @、斜杠换成两个下划线，每个模块各不相同，能认回来', () => {
    expect(sharedFileNameOf('react/jsx-runtime')).toBe('react__jsx-runtime');
    expect(sharedFileNameOf('@openatelier/sdk')).toBe('openatelier__sdk');
    const fileNames = PAGE_SHARED_MODULES.map((name) => sharedFileNameOf(name));
    expect(new Set(fileNames).size).toBe(fileNames.length);
    for (const name of PAGE_SHARED_MODULES) {
      expect(sharedModuleOfFileName(sharedFileNameOf(name))).toBe(name);
    }
    expect(sharedModuleOfFileName('react__jsx-runtime.js')).toBeUndefined();
  });

  test('ES 模块整个转出具名导出', () => {
    expect(sharedEntrySource('zod')).toBe('export * from "zod";\n');
  });

  test('CommonJS 包逐个写出具名导出，default 是整个导出对象；不是合法标识符的名字和 default 不写', () => {
    const source = sharedEntrySource('react', [
      'useState',
      'default',
      'Children',
      '__SECRET-NOT-ID',
    ]);
    expect(source).toBe(
      [
        'import shared from "react";',
        'export default shared;',
        'export const { useState, Children } = shared;',
        '',
      ].join('\n'),
    );
  });

  test('import map 给每个共享模块一个地址', () => {
    const importMap: unknown = JSON.parse(
      importMapOf((name) => `./shared/${sharedFileNameOf(name)}.js`),
    );
    expect(importMap).toEqual({
      imports: Object.fromEntries(
        PAGE_SHARED_MODULES.map((name) => [name, `./shared/${sharedFileNameOf(name)}.js`]),
      ),
    });
  });

  test('两边都打进去的模块算重叠，构建工具的虚拟模块不算', () => {
    const page = [
      '/repo/packages/sdk/src/shortcut.ts',
      '\0vite/preload-helper',
      '/repo/apps/web/src/main.tsx',
    ];
    const shared = [
      '/repo/packages/sdk/src/shortcut.ts',
      '\0vite/preload-helper',
      '/repo/packages/sdk/src/index.ts',
    ];
    expect(overlappingModules(page, shared)).toEqual(['/repo/packages/sdk/src/shortcut.ts']);
    expect(overlappingModules(['/repo/apps/web/src/main.tsx'], shared)).toEqual([]);
  });
});
