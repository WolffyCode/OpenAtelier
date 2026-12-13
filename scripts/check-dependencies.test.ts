import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, onTestFinished, test } from 'vitest';
import {
  checkInternalDependencies,
  checkCanvasKernelImports,
  checkReactFreeEntries,
  checkSafeModeImports,
  checkPluginDependencies,
  checkPluginSharedImports,
  checkPluginTypeImports,
  checkRelativeImports,
  checkThirdPartyDependencies,
  type WorkspacePackage,
} from './check-dependencies.ts';

function makePackage(
  name: string,
  dir: string,
  dependencies: Record<string, string> = {},
): WorkspacePackage {
  return { name, dir, dependencies, devDependencies: {} };
}

/** 只有开发依赖的插件包。 */
function makePluginWithDevDependencies(
  name: string,
  devDependencies: Record<string, string>,
): WorkspacePackage {
  return { ...makePackage(name, 'plugins/consumer'), devDependencies };
}

const ALL_PACKAGES = [
  makePackage('@openatelier/protocol', 'packages/protocol'),
  makePackage('@openatelier/sdk', 'packages/sdk'),
  makePackage('@openatelier/ui', 'packages/ui'),
  makePackage('@openatelier/client-core', 'packages/client-core'),
  makePackage('@openatelier/host-core', 'packages/host-core'),
  makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree'),
  makePackage('@openatelier/web', 'apps/web'),
  makePackage('@openatelier/host', 'apps/host'),
  makePackage('@openatelier/desktop', 'apps/desktop'),
];

describe('内部依赖方向', () => {
  test('核心包只能往下依赖', () => {
    const sdk = makePackage('@openatelier/sdk', 'packages/sdk', {
      '@openatelier/protocol': 'workspace:*',
      '@openatelier/client-core': 'workspace:*',
    });
    expect(checkInternalDependencies(sdk, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/client-core'),
    ]);
  });

  test('插件只能依赖 sdk、ui、testkit', () => {
    const plugin = makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree', {
      '@openatelier/sdk': 'workspace:*',
      '@openatelier/client-core': 'workspace:*',
    });
    expect(checkInternalDependencies(plugin, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/client-core'),
    ]);
  });

  test('tests/fixtures/plugins 下的示例插件跟正式插件一样，只能依赖 sdk、ui、testkit', () => {
    const fixture = makePackage(
      '@openatelier/plugin-test-cards',
      'tests/fixtures/plugins/test-cards',
      {
        '@openatelier/sdk': 'workspace:*',
        '@openatelier/workbench': 'workspace:*',
      },
    );
    expect(checkInternalDependencies(fixture, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/workbench'),
    ]);
  });

  test('入口能依赖公共包和插件，只有 Mac 客户端能依赖别的入口', () => {
    const web = makePackage('@openatelier/web', 'apps/web', {
      '@openatelier/client-core': 'workspace:*',
      '@openatelier/plugin-agent-tree': 'workspace:*',
      '@openatelier/host': 'workspace:*',
    });
    const desktop = makePackage('@openatelier/desktop', 'apps/desktop', {
      '@openatelier/web': 'workspace:*',
      '@openatelier/host': 'workspace:*',
    });
    expect(checkInternalDependencies(web, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/host'),
    ]);
    expect(checkInternalDependencies(desktop, ALL_PACKAGES)).toEqual([]);
  });

  test('内部依赖必须写 workspace:*', () => {
    const ui = makePackage('@openatelier/ui', 'packages/ui', { '@openatelier/sdk': '^0.0.0' });
    expect(checkInternalDependencies(ui, ALL_PACKAGES)).toEqual([
      expect.stringContaining('要写成 workspace:*'),
    ]);
  });

  test('cordis 只有 sdk、client-core、host-core、testkit 和提供共享模块的壳子能直接依赖', () => {
    const plugin = makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree', {
      cordis: 'workspace:*',
    });
    const hostCore = makePackage('@openatelier/host-core', 'packages/host-core', {
      cordis: 'workspace:*',
    });
    expect(checkInternalDependencies(plugin, ALL_PACKAGES)).toEqual([
      expect.stringContaining('要经 @openatelier/sdk 拿'),
    ]);
    expect(checkInternalDependencies(hostCore, ALL_PACKAGES)).toEqual([]);
  });

  // 需求 0237：壳子提供共享模块，cordis 在表里；不在表里的 vendor 包壳子照样不能直接依赖
  test('壳子能直接依赖 cordis，不能直接依赖别的 vendor 包', () => {
    const web = makePackage('@openatelier/web', 'apps/web', {
      cordis: 'workspace:*',
      '@cordisjs/loader': 'workspace:*',
    });
    expect(checkInternalDependencies(web, ALL_PACKAGES)).toEqual([
      expect.stringContaining('@openatelier/web 不能直接依赖 @cordisjs/loader'),
    ]);
  });
});

describe('第三方依赖', () => {
  test('Electron 只在 Mac 客户端里，且版本写死', () => {
    const web = makePackage('@openatelier/web', 'apps/web', { electron: '44.2.0' });
    expect(checkThirdPartyDependencies(web)).toEqual([
      expect.stringContaining('Electron 只在 Mac 客户端入口里出现'),
    ]);
    const desktop = makePackage('@openatelier/desktop', 'apps/desktop', { electron: '^44.2.0' });
    expect(checkThirdPartyDependencies(desktop)).toEqual([
      expect.stringContaining('electron 要写死版本'),
    ]);
  });

  test('核心和 host 侧不依赖 React', () => {
    const clientCore = makePackage('@openatelier/client-core', 'packages/client-core', {
      react: '^19.3.1',
    });
    const ui = makePackage('@openatelier/ui', 'packages/ui', { react: '^19.3.1' });
    expect(checkThirdPartyDependencies(clientCore)).toHaveLength(1);
    expect(checkThirdPartyDependencies(ui)).toEqual([]);
  });
});

describe('相对路径导入', () => {
  const clientCore = makePackage('@openatelier/client-core', 'packages/client-core');

  test('包内的相对导入可以', () => {
    const files = [
      { path: 'packages/client-core/src/a/b.ts', content: "import { c } from '../c.ts';" },
    ];
    expect(checkRelativeImports(clientCore, files)).toEqual([]);
  });

  test('跨出包目录的相对导入不行', () => {
    const files = [
      {
        path: 'packages/client-core/src/index.ts',
        content:
          "export { x } from '../../sdk/src/index.ts';\nconst y = await import('../../ui/src/y.ts');",
      },
    ];
    expect(checkRelativeImports(clientCore, files)).toHaveLength(2);
  });
});

describe('插件依赖别的插件（需求 0243）', () => {
  const provider = makePackage('@openatelier/plugin-provider', 'plugins/provider');

  test('正式插件和示例插件都不能把别的插件写进 dependencies', () => {
    for (const directory of ['plugins/consumer', 'tests/fixtures/plugins/consumer']) {
      const consumer = makePackage('@openatelier/plugin-consumer', directory, {
        '@openatelier/sdk': 'workspace:*',
        '@openatelier/plugin-provider': 'workspace:*',
      });
      expect(checkPluginDependencies(consumer, [consumer, provider])).toEqual([
        expect.stringContaining('只能把 @openatelier/plugin-provider 写进 devDependencies'),
      ]);
    }
  });

  test('写进 devDependencies 可以，依赖方向不报', () => {
    const consumer = makePluginWithDevDependencies('@openatelier/plugin-consumer', {
      '@openatelier/sdk': 'workspace:*',
      '@openatelier/plugin-provider': 'workspace:*',
    });
    expect(checkPluginDependencies(consumer, [consumer, provider])).toEqual([]);
    expect(checkInternalDependencies(consumer, [consumer, provider])).toEqual([]);
  });

  test('入口、公共包不算插件，插件照样不能依赖它们', () => {
    const consumer = makePluginWithDevDependencies('@openatelier/plugin-consumer', {
      '@openatelier/web': 'workspace:*',
    });
    expect(checkInternalDependencies(consumer, [consumer, provider, ...ALL_PACKAGES])).toEqual([
      expect.stringContaining('不能依赖 @openatelier/web'),
    ]);
  });

  test('从别的插件只许 import type、export type；类型位置的 import()、注释和字符串里的字样不算', () => {
    const consumer = makePackage('@openatelier/plugin-consumer', 'plugins/consumer');
    const files = [
      {
        path: 'plugins/consumer/src/types.ts',
        content: [
          "import type { EchoContract } from '@openatelier/plugin-provider/shared';",
          "import type {\n  A,\n  B,\n} from '@openatelier/plugin-provider';",
          "export type { EchoContract } from '@openatelier/plugin-provider/shared';",
          "type Echo = import('@openatelier/plugin-provider/shared').EchoContract;",
          "type Point = typeof import('@openatelier/plugin-provider/shared');",
          "// import { echoContract } from '@openatelier/plugin-provider/shared';",
          'const text = "import(\'@openatelier/plugin-provider\')";',
          "import { defineRpc } from '@openatelier/sdk';",
        ].join('\n'),
      },
    ];
    expect(checkPluginTypeImports(consumer, files, [consumer, provider])).toEqual([]);
  });

  test('值导入（含带注释的多行写法、紧挨着的 from）、只给名字标 type、副作用导入、export *、动态 import（含模板字符串）都不行', () => {
    const consumer = makePackage('@openatelier/plugin-consumer', 'plugins/consumer');
    const statements = [
      "import { echoContract } from '@openatelier/plugin-provider/shared';",
      "import { type EchoContract } from '@openatelier/plugin-provider/shared';",
      "import '@openatelier/plugin-provider';",
      "export * from '@openatelier/plugin-provider';",
      "const loaded = await import('@openatelier/plugin-provider');",
      "import {\n  echoContract, // 说明\n} from '@openatelier/plugin-provider/shared';",
      "import { echo /* 说明 */ } from '@openatelier/plugin-provider/shared';",
      'const loaded = await import(`@openatelier/plugin-provider`);',
      "import {echo}from'@openatelier/plugin-provider';",
    ];
    const files = statements.map((content, index) => ({
      path: `plugins/consumer/src/file-${index}.ts`,
      content,
    }));
    expect(checkPluginTypeImports(consumer, files, [consumer, provider])).toHaveLength(
      statements.length,
    );
  });

  test('来源不是写死的地址的动态 import 核不了，插件里不许', () => {
    const consumer = makePackage('@openatelier/plugin-consumer', 'plugins/consumer');
    const files = [
      { path: 'plugins/consumer/src/a.ts', content: 'const loaded = await import(`./${name}`);' },
    ];
    expect(checkPluginTypeImports(consumer, files, [consumer, provider])).toEqual([
      expect.stringContaining('动态 import 的来源不是写死的地址'),
    ]);
  });

  test('名字只是前缀相同的包不算那个插件；不是插件的包不查', () => {
    const consumer = makePackage('@openatelier/plugin-consumer', 'plugins/consumer');
    const files = [
      {
        path: 'plugins/consumer/src/a.ts',
        content: "import { x } from '@openatelier/plugin-provider-extra';",
      },
    ];
    expect(checkPluginTypeImports(consumer, files, [consumer, provider])).toEqual([]);
    const library = makePackage('@openatelier/sdk', 'packages/sdk');
    const libraryFiles = [
      {
        path: 'packages/sdk/src/a.ts',
        content: "import { x } from '@openatelier/plugin-provider';",
      },
    ];
    expect(checkPluginTypeImports(library, libraryFiles, [library, provider])).toEqual([]);
  });
});

test('依赖门禁真实入口拒绝假插件导入另一插件包', () => {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-dependency-check-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  const packages = [
    {
      path: 'consumer',
      name: '@openatelier/plugin-consumer',
      dependencies: { '@openatelier/plugin-provider': 'workspace:*' },
    },
    { path: 'provider', name: '@openatelier/plugin-provider' },
  ];
  for (const pkg of packages) {
    mkdirSync(join(root, 'plugins', pkg.path), { recursive: true });
    writeFileSync(join(root, 'plugins', pkg.path, 'package.json'), JSON.stringify(pkg));
  }
  writeFileSync(join(root, 'plugins/consumer/index.ts'), "import '@openatelier/plugin-provider';");
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./check-dependencies.ts', import.meta.url))],
    { cwd: root, encoding: 'utf8' },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    '@openatelier/plugin-consumer 只能把 @openatelier/plugin-provider 写进 devDependencies',
  );
  expect(result.stderr).toContain("'@openatelier/plugin-provider' 是别的插件");
});

describe('画布只经内核服务（需求 0273）', () => {
  const canvasFile = 'packages/workbench/src/canvas/canvas-view.tsx';

  test('画布自己的目录、取门面的那一行、本机偏好、浮岛里的 slot 可以', () => {
    const content = [
      "import { a } from '../card/tab-body.tsx';",
      "import { b } from './canvas-runtime.ts';",
      "import { useShellService } from '../shell-service.ts';",
      "import type { Prefs } from '../prefs.ts';",
      "import { c } from '../island/canvas-island-controls.tsx';",
    ].join('\n');
    expect(checkCanvasKernelImports([{ path: canvasFile, content }])).toEqual([]);
  });

  test('浮岛里画画布那几格的 slot 文件也查：另外只许浮岛的 slot 和样式，别的浮岛文件、内核文件不行', () => {
    const slotFile = 'packages/workbench/src/island/canvas-island-controls.tsx';
    const allowed = [
      "import { IslandSlotContext } from './island-slot.ts';",
      "import styles from './island.module.css';",
      "import { saveMinimapShown } from '../canvas/minimap-prefs.ts';",
      "import { useShellService } from '../shell-service.ts';",
    ].join('\n');
    expect(checkCanvasKernelImports([{ path: slotFile, content: allowed }])).toEqual([]);
    const content = "import { a } from './island.tsx';\nimport { messages } from '../messages.ts';";
    expect(checkCanvasKernelImports([{ path: slotFile, content }])).toHaveLength(2);
  });

  test('别的内核文件不行；测试和测试工具不算，画布以外的目录不管', () => {
    const content = "import { messages } from '../messages.ts';";
    expect(checkCanvasKernelImports([{ path: canvasFile, content }])).toHaveLength(1);
    expect(
      checkCanvasKernelImports([
        { path: 'packages/workbench/src/canvas/canvas-view.test.tsx', content },
        { path: 'packages/workbench/src/drag/drag-testing.ts', content },
        { path: 'packages/workbench/src/island/island.tsx', content },
      ]),
    ).toEqual([]);
  });
});

describe('安全模式页只用内核的东西（需求 0267）', () => {
  const safeModeFile = 'packages/workbench/src/safe-mode/safe-mode-page.tsx';

  test('内核文件、自己目录、软件更新都行', () => {
    const content = [
      "import { useShellService } from '../shell-service.ts';",
      "import { useWorkbench } from '../workbench-context.ts';",
      "import { useAppUpdateEntry } from '../app-update/use-app-update.ts';",
      "import { safeModeMessages } from './safe-mode-messages.ts';",
    ].join('\n');
    expect(checkSafeModeImports([{ path: safeModeFile, content }])).toEqual([]);
  });

  test('画布、浮岛、设置的代码不行（多行、双引号也查）；测试和别的目录不管', () => {
    const content = [
      "import { CARDS } from '../canvas/canvas-commands.ts';",
      'import { Island } from "../island/island.tsx";',
      'import {\n  settingsEntryOf,\n} from "../settings/settings-entry-of.ts";',
    ].join('\n');
    expect(checkSafeModeImports([{ path: safeModeFile, content }])).toHaveLength(3);
    expect(
      checkSafeModeImports([
        { path: 'packages/workbench/src/safe-mode/safe-mode-page.test.tsx', content },
        { path: 'packages/workbench/src/workbench.tsx', content },
      ]),
    ).toEqual([]);
  });
});

describe('不带 React 的入口（需求 0288）：Mac 主进程也引的文件', () => {
  const entry = 'packages/ui/src/app-update/update-text.ts';
  const helper = 'packages/ui/src/app-update/helper.ts';

  test('入口连同它相对 import 的文件只引 sdk、protocol：过', () => {
    const files = [
      {
        path: entry,
        content:
          "import { formatMessage } from '@openatelier/sdk';\nimport { x } from './helper.ts';",
      },
      { path: helper, content: "import type { AppUpdateState } from '@openatelier/protocol';" },
    ];
    expect(checkReactFreeEntries(files, [entry])).toEqual([]);
  });

  test('隔一层的文件引了 react、引了带 React 的 ui 主入口、拉进 .tsx：都抓到', () => {
    const files = [
      {
        path: entry,
        content: "import { x } from './helper.ts';\nimport { View } from './view.tsx';",
      },
      {
        path: helper,
        content: "import { useState } from 'react';\nimport { Button } from '@openatelier/ui';",
      },
      { path: 'packages/ui/src/app-update/view.tsx', content: '' },
    ];
    const violations = checkReactFreeEntries(files, [entry]);
    expect(violations).toHaveLength(3);
    expect(violations.join('\n')).toMatch(/'react'/);
    expect(violations.join('\n')).toMatch(/'@openatelier\/ui'/);
    expect(violations.join('\n')).toMatch(/view\.tsx/);
  });

  test('入口不在这一批文件里（别的包）：不查', () => {
    expect(checkReactFreeEntries([{ path: helper, content: "import 'react';" }], [entry])).toEqual(
      [],
    );
  });
});

describe('插件只按共享模块的名字 import（需求 0288）', () => {
  const plugin = makePackage('@openatelier/plugin-consumer', 'plugins/consumer');

  test('进包的源文件里写一句共享模块的深路径就挂；说明跟打包时那条一样', () => {
    const files = [
      {
        path: 'plugins/consumer/src/client/models/about.ts',
        content: "import { isStillOffered } from '@openatelier/ui/update-text';",
      },
    ];
    expect(checkPluginSharedImports(plugin, files)).toEqual([
      expect.stringContaining('@openatelier/ui/update-text 是共享模块的深路径'),
    ]);
  });

  test('按名单上的名字、import type、测试文件里的、不是共享模块的包都不算；不是插件的包不查', () => {
    const files = [
      {
        path: 'plugins/consumer/src/a.ts',
        content: [
          "import { useText } from '@openatelier/ui';",
          "import { createRoot } from 'react-dom/client';",
          "import type { UpdateText } from '@openatelier/ui/update-text';",
          "import { startTestPage } from '@openatelier/testkit/page';",
        ].join('\n'),
      },
      {
        path: 'plugins/consumer/src/a.test.ts',
        content: "import { updateMessages } from '@openatelier/ui/update-text';",
      },
    ];
    expect(checkPluginSharedImports(plugin, files)).toEqual([]);
    const core = makePackage('@openatelier/desktop', 'apps/desktop');
    const coreFiles = [
      {
        path: 'apps/desktop/src/app-menu.ts',
        content: "import { updateMessages } from '@openatelier/ui/update-text';",
      },
    ];
    expect(checkPluginSharedImports(core, coreFiles)).toEqual([]);
  });
});
