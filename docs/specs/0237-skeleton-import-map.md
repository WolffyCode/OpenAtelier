# 0237 共享模块和 import map

> **状态：** 已完成
> **分支：** `feat/skeleton-import-map`

## 背景

插件机制的骨架要让插件的前端部分在运行时才加载：从 host 取 `page.js`，用 `import()` 装上，不再在构建时编进页面（运行时装载是后面的需求）。运行时加载的模块只有裸导入（`import { useState } from 'react'`），浏览器不认，要靠页面 `<head>` 里的 import map 解析；而且插件拿到的 React、sdk、ui、zod、cordis 必须是页面自己用的那一份。多一份 React，hooks 直接报错；多一份 sdk（连同它转出的 protocol），`instanceof RemoteError` 就认不出。

现在页面构建把这些模块全打进自己的脚本，没有地方能让插件指过来。这份需求让壳子提供共享模块：表只在 sdk 写一份，正式构建把它们单独构建出来，页面自己的代码也经 import map 取；开发模式（Vite）照样能用同一张 import map。

## 用户场景

1. 插件作者照常写 `import { useState } from 'react'`、`import { defineComponent } from '@openatelier/sdk'`，打包时这些都设成 external。装到用户的 Mac 客户端上以后，插件拿到的就是页面那一份，hooks、`instanceof` 都照常。
2. 开发者在 `pnpm dev:web` 的开发页面里试运行时加载的插件，行为跟正式构建一样。
3. 有人给 sdk 加了一个依赖，页面又直接 import 了它，结果页面上多了一份：构建直接失败，报出是哪个模块。

## 验收标准

- [x] 共享模块表只在 sdk 写一份，分两层：插件能 import 的 `SHARED_MODULES`（`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`zod`、`cordis`、`@openatelier/sdk`、`@openatelier/ui`），只给壳子和 sdk 共用的 `APP_SHARED_MODULES`（`@openatelier/protocol`、`@openatelier/config`、`react/jsx-dev-runtime`）。
- [x] 正式构建（测试构建、Mac 客户端用的同一份）把共享模块单独构建进产物的 `shared/`，每个模块一个入口。`<head>` 里的 import map 在任何模块脚本之前，每个共享模块一项，指的文件都在。页面自己的脚本里不带共享模块的代码，共享构建产出的样式挂在页面上。
- [x] 测试构建的页面运行时 import 一个没经过构建、只有裸导入的模块：它经 import map 拿到的每个共享模块的每个导出，都跟页面自己的代码拿到的是同一个。它用 hooks 的组件交给页面的 React 画得出来、点得动，控制台没有错误。
- [x] 开发模式（Vite 开发服务器）做同样的事，结果一样。
- [x] 页面构建和共享构建打进了同一个模块时构建失败，报错里写着是哪些模块。
- [x] 页面里的 CommonJS 代码 `require` 共享模块时构建失败，报错里写着是哪个模块：不然它会变成浏览器里没有的 `require` 垫片，构建能过、运行时才报错。
- [x] `apps/web` 直接依赖全部共享模块，依赖边界随之只给壳子放开 `cordis`。sdk 的子路径 `@openatelier/sdk/shortcut` 删掉：它是页面和共享构建里会出两份的那一处。
- [x] 现有行为不变：0 个插件的空壳版照样起得来，Chromium 端到端和 Mac 客户端照常。

## 设计

### 要解决的问题

运行时加载的插件要跟页面共用一份共享模块。正式构建和开发模式下页面的模块是两种来法：正式构建是 Rolldown 打的包；开发模式由 Vite 按文件提供，第三方包先预构建。两种都得让插件经 import map 指到页面那一份。

### 接口

- `@openatelier/sdk` 新导出：`SHARED_MODULES`、`APP_SHARED_MODULES`（`as const` 的数组）和 `SharedModuleName`（两层合起来的说明符类型）。后面打插件包（external）、host 的模块解析钩子、插件检查都读这一份。
- `@openatelier/testkit` 的 `TestHook` 加 `sharedModules`：页面自己的代码 import 到的共享模块，按模块名。只在开发模式和测试构建里有，端到端拿它跟运行时 import 的比。
- `@openatelier/sdk/shortcut` 子路径删掉。唯一用它的 `apps/web/src/desktop-bridge.ts` 本来就从 sdk 主入口取版本号，Mac 客户端主进程已经拉进了整个 sdk，「只拿这一个文件」的理由不在了。

### 怎么做

- `apps/web/src/boot/import-map.ts` 放构建和开发服务器共用的纯规则：壳子提供的模块（两层合起来）、文件名、入口源码、import map 内容、重叠检查。读文件、起构建的部分在 `apps/web/vite.config.ts`。
- **正式构建**：页面构建把共享模块设成 external；构建开头在同一个进程里另起一次共享构建，只在内存里产出，再由页面构建一起写进 `shared/`。共享构建一次构建，每个共享模块一个入口，互相引用的部分落进共用的块，所以全局一份。入口文件名不带哈希：import map 按名字指，Mac 客户端从本地文件读，没有 HTTP 缓存要躲。共享构建出的样式（ui 组件的）用 `<link>` 挂在页面主样式之前。
- **入口源码**：ES 模块写 `export * from '<名字>'`。CommonJS 包（React 一家）只写 `export *` 拿不到具名导出，所以构建时在 Node 里 require 一次读出导出名，逐个写出来，`default` 是整个导出对象。哪个是 CommonJS，按 import 条件解析到的文件判断：`.cjs`，或者最近的 `package.json` 没写 `"type": "module"` 的 `.js`。
- **开发模式**：每个共享模块一个虚拟模块入口（`virtual:openatelier/shared/<文件名>`），import map 指向 Vite 给它的地址。虚拟入口里的裸导入跟页面自己的一样，由 Vite 改写到同一个预构建地址，所以是同一份。页面自己的代码照旧由 Vite 改写，不经 import map。
- **重叠检查**：页面构建收尾时，拿页面构建和共享构建打进去的模块 id 比，有重叠就构建失败（虚拟模块除外）。
- **怎么设 external**：不用 `external` 选项，而是在页面构建最先跑的 `resolveId` 钩子里认共享模块。`import` 进来的设成 external；CommonJS 代码 `require` 进来的直接构建失败，因为 external 的 `require` 会被换成浏览器里没有的垫片。重叠检查管不到这种情况：两边没有同一个模块。

### 改的门禁规则

依赖边界原来规定 cordis 只有 `sdk`、`client-core`、`host-core`、`testkit` 能直接依赖，别的包经 sdk 拿（`scripts/check-dependencies.ts`）。壳子成了共享模块的提供方，共享入口要从壳子解析到 cordis，所以这条规则本身改成：`apps/web` 也能直接依赖 `cordis`。只放开 `cordis` 这一个，因为只有它在共享模块表里；`@cordisjs/*` 这几个别的 vendor 包，壳子照样不能直接依赖，插件照旧经 sdk 拿。

### 为什么这样定

- 表放在 sdk：插件作者、打包、host、页面都认它，跟插件接口级别同一处。
- 共享构建嵌在页面构建里跑：`vite build`、测试构建、Mac 客户端打包、端到端的预览服务都只认这一条命令，不用每处都多加一步。
- 壳子直接依赖全部共享模块：壳子是提供方，共享入口从壳子解析。原来 zod、cordis、protocol、config 只是间接依赖，在 pnpm 的严格隔离下从壳子解析不到。

### 考虑过但没选的

- 页面一启动用脚本动态插 import map：浏览器要求 import map 在任何模块加载之前，由构建直接写进 `<head>` 最稳。
- 共享模块另跑一条构建命令、先写盘：那样每个调 `vite build` 的地方都得多加一步，还要管先后。
- 开发模式里页面自己的代码也经 import map：要把 Vite 对裸导入的改写关掉，等于不用它的依赖预构建，代价大，也没有必要。

### 已定的默认

- ES 模块的 `default` 不转出，插件和壳子都只用具名导入（现在仓库里没有默认导入共享模块的地方）。
- `react/jsx-dev-runtime` 放进 `APP_SHARED_MODULES`：不按生产模式构建时（开发服务器、开发模式的构建、单测里跑的构建），JSX 编出来的导入是它，壳子和 ui 都会用到。重叠检查第一次跑就抓到了它。
- 共享入口的文件名：去掉 `@`，斜杠换成两个下划线，比如 `openatelier__sdk.js`、`react__jsx-runtime.js`。
- 开发服务器把 `/plugins/` 转给开发 host 不在这份里做，归运行时装载那份需求。
- 插件包要按生产模式的 JSX 打（只 import `react/jsx-runtime`），或者插件检查拒收 `react/jsx-dev-runtime`：它在「插件不许直接 import」那一层，可插件本来就依赖 react，依赖边界拦不住它。交给打插件包和插件检查那份需求。
- CommonJS 包是怎么认出来的：按 Node 的解析（import 条件）找到文件再判格式，不按打包器的浏览器条件。现在表里的模块两种解析落到同一种格式；以后加的模块要是 browser 条件指向别的格式，判断就得改。

### 技术验证（原型 P1，分支 `spike/skeleton-p1`，不合并）

| 问题                                                          | 结论                                                                                                                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 去掉编进页面的插件以后，0 个插件能不能完整起来                | 能：出厂清单清空、空数据目录，开发版和正式构建都起得来，画布、浮岛、设置的「插件」页签都能用，控制台和 host 日志都没有错误                     |
| import map 在开发模式和正式构建下，插件拿到的是不是页面那一份 | 是：同一个探针插件只构建一次，两种页面里 React 一家、zod、sdk、ui、cordis 都是同一份，换代数后也还是，插件的 hooks 组件由页面的 React 画得出来 |
| 加载前核一个几百 MB 的插件目录要多久                          | 18,553 个文件、321.6 MB，每个文件算 sha256 对表、找多余文件：并发 32 约 0.8 秒，一个一个算约 1.9 秒（M1 Pro，热缓存）                          |

原型顺带发现四件事，本需求改了前三件：壳子没直接依赖 zod 这几个模块；`@openatelier/sdk/shortcut` 在页面和共享构建里各有一份；共享构建的样式要挂到页面上。第四件是打插件包时引擎的 `node_modules` 要用平铺布局，归打包那份需求。

### 怎么验证

见下面的验收记录。

## 验收记录

| 验收标准                                                                                           | 怎么验的                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 共享模块表只在 sdk 写一份，分两层                                                                  | `apps/web/src/boot/import-map.test.ts`「壳子提供插件能用的和只给壳子、sdk 的两层，一个不重」                                                                                                                                                                                       |
| 正式构建把共享模块单独构建进 `shared/`，import map 在模块脚本之前，页面脚本不带共享模块，样式挂上  | `apps/web/build.test.ts` 的 `共享模块单独构建进 shared/，页面经 <head> 里的 import map 取，自己的脚本里不带它们（需求 0237）`；原有的「首屏脚本在 `<head>` 最前面」那一条照样过                                                                                                    |
| 测试构建：运行时 import 的模块拿到的是页面那一份，hooks 组件画得出来                               | `tests/e2e/shared-modules.spec.ts`「测试构建：……」；去掉 import map 再跑，报「Failed to resolve module specifier "react"」失败                                                                                                                                                     |
| 开发模式：同上                                                                                     | `tests/e2e/shared-modules.spec.ts`「开发模式（Vite）：……」；去掉 import map 再跑，同样失败                                                                                                                                                                                         |
| 两边打进同一个模块就构建失败                                                                       | `apps/web/src/boot/import-map.test.ts`「两边都打进去的模块算重叠，构建工具的虚拟模块不算」；第一次跑构建检查时它抓到了 `react/jsx-dev-runtime`，构建失败，报错里写着两个文件                                                                                                       |
| 页面里的 CommonJS 代码 `require` 共享模块就构建失败                                                | `apps/web/build.test.ts`「页面里的 CommonJS 代码 require 共享模块就构建失败，报错里写着是哪个模块（需求 0237）」：页面入口加一行 import `react/compiler-runtime`（CommonJS，里面 `require('react')`），构建失败；改之前同样的注入构建能过，产物里是 `require` 垫片（审核员实测）   |
| `apps/web` 直接依赖全部共享模块（依赖边界只给壳子放开 `cordis`），`@openatelier/sdk/shortcut` 删掉 | `apps/web/package.json`、`packages/sdk/package.json`；`pnpm typecheck`、`pnpm check:quick`；`scripts/check-dependencies.test.ts`「壳子能直接依赖 cordis，不能直接依赖别的 vendor 包」                                                                                              |
| 现有行为不变                                                                                       | `pnpm check:quick`；`apps/web/build.test.ts` 原有各条（含空壳版）照样过；Chromium 端到端 `tests/e2e/web-entry.spec.ts`、`tests/e2e/settings/` 共 36 条过；Mac 客户端 `tests/desktop/settings.spec.ts` 3 条过（测试构建经 `openatelier://app/` 加载，`shared/` 下的文件照样取得到） |
