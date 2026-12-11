// knip 的配置（需求 0242 从 knip.jsonc 换成 TS：要 import 待改造名单）。各包的 ignoreDependencies：搭骨架时按预计用途一次装好、
// 还没用上的依赖。用上之后 knip 会报「Remove from ignoreDependencies」，pnpm check 随之失败，要从这里删掉那一项。
// 根上的 secretlint 规则包由 .secretlintrc.json 按名字加载，knip 看不出来，所以长期留在名单里。
import type { KnipConfig } from 'knip';
import { PENDING_GLOBS } from './scripts/lib/pending-plugins.ts';

const config: KnipConfig = {
  ignoreWorkspaces: ['vendor/cordis/*'],
  // 待改造名单里的插件和依赖它们的测试不报问题（需求 0242）；它们照样算使用方，只被它们用到的导出、依赖不算没人用。
  // 拼成一个 glob：分开写的话，名单里本来就没问题的那几条会被提示「多余」，而检查把提示当错误
  ignore: [`{${PENDING_GLOBS.join(',')}}`],
  // macOS 自带的命令：测试用 xattr 给文件加扩展属性（scripts/release/package-checks.test.ts）；iconutil 打、拆软件图标的
  // .icns（scripts/release/render-app-icons.ts、apps/desktop/src/app-icons.test.ts）
  ignoreBinaries: ['xattr', 'iconutil'],
  workspaces: {
    '.': {
      // 记录登记的运行时由打包命令现生成的入口按路径 import（需求 0241）；测试夹具的打包、放进插件仓由 testkit 起子进程跑
      // 开发 host 构建仓库插件起子进程跑 build-repo-plugin.ts（需求 0242）
      entry: [
        'scripts/*.ts',
        'scripts/plugins/record-runtime.ts',
        'scripts/plugins/build-repo-plugin.ts',
      ],
      // 经机器锁脚本或显式手动命令运行的 Playwright 配置，knip 从命令调用里看不出来
      playwright: {
        config: [
          'playwright.config.ts',
          'playwright.perf.config.ts',
          'tests/desktop/manual/playwright.config.ts',
        ],
      },
      // 引擎契约测试（pnpm check:engine）、host 的性能基准（pnpm test:perf:host）用单独的 vitest 配置跑，
      // knip 默认只认 vitest.config.ts
      vitest: {
        config: ['vitest.config.ts', 'vitest.engine.config.ts', 'vitest.perf.config.ts'],
      },
      // jscpd 由 scripts/check-duplication.ts 按 node_modules/.bin 里的路径起（要带上待改造名单），knip 看不出来
      ignoreDependencies: ['@secretlint/secretlint-rule-preset-recommend', 'jscpd'],
    },
    'apps/desktop': {
      // 窗口的 preload 由主进程按路径交给 Electron，knip 从 import 里看不出来
      entry: ['src/preload.cjs'],
      ignoreDependencies: ['electron-builder'],
    },
    'apps/web': {
      // 测试构建的夹具插件由 vite.config.ts 按 tests/fixtures/plugins/test-build.json 现生成的模块按包名 import（需求 0106、
      // 0242），knip 从源码里看不出来
      ignoreDependencies: ['@openatelier/plugin-demo-backend'],
    },
    'apps/host': {
      // 测试起的 host 进程跑 example-host、fake-agents-host；打包后的入口由打包脚本按路径交给 Vite（需求 0224）。
      // knip 从 import 里看不出来
      entry: [
        'src/testing/example-host.ts',
        'src/testing/fake-agents-host.ts',
        'src/packaged-main.ts',
      ],
    },
    'packages/host-core': {
      ignoreDependencies: [
        '@cordisjs/fs',
        '@cordisjs/fs-node',
        '@cordisjs/hmr',
        '@cordisjs/loader',
      ],
    },
    'packages/ui': {
      ignoreDependencies: ['@codemirror/merge', '@codemirror/state', '@codemirror/view'],
    },
    'packages/workbench': {
      ignoreDependencies: ['@openatelier/config'],
    },
    // 演示卡 v2 的后台部分只由 testkit 的 DEMO_CARD_V2 覆盖按路径拷进测试现打的包（需求 0246），没人 import 它
    'plugins/demo-card': {
      entry: ['testing/v2/src/host/index.ts'],
    },
  },
};

export default config;
