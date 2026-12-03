# vendor

这里放复制进来的第三方源码。现在只有 cordis（前后端共用的插件框架）。复制源码而不用 npm 包，是因为 cordis 还在 rc 阶段、接口不稳定：复制进来，版本锁死，需要时可以打补丁，每处补丁都有记录。

这组包共用一份上游的 MIT 许可证（`cordis/LICENSE`），各包保留上游的 README。

## 清单

上游仓库：`https://github.com/cordiverse/cordis`，提交 `54cbf0f930507a4fef8b2ad4fe4d4d573fa08292`（标签 `v4.0.0-rc.14`）。

| 目录             | 包名                | 版本        | 上游目录           |
| ---------------- | ------------------- | ----------- | ------------------ |
| `cordis/core`    | `cordis`            | 4.0.0-rc.14 | `packages/core`    |
| `cordis/loader`  | `@cordisjs/loader`  | 1.0.0-rc.11 | `packages/loader`  |
| `cordis/hmr`     | `@cordisjs/hmr`     | 2.0.0-rc.1  | `packages/hmr`     |
| `cordis/fs`      | `@cordisjs/fs`      | 2.0.0-rc.1  | `packages/fs/core` |
| `cordis/fs-node` | `@cordisjs/fs-node` | 1.0.0-rc.0  | `packages/fs/node` |

只复制了各包的 `src/` 和 `README.md`。这些没有复制：上游的测试、`cordis` 包的命令行入口 `bin.js`，以及用不到的包（`@cordisjs/include`、`@cordisjs/logger-console` 等）。它们依赖的第三方库仍从 npm 装：`cosmokit`、`@standard-schema/spec`、`schemastery`、`picomatch`、`chokidar`、`@babel/code-frame`。可选依赖 `node-addon-require-builtin` 没有装：它在 Electron 44 里用不了，开发期热重载要用的内部模块改由 Node 的 `--expose-internals` 提供。

## 怎么用

`pnpm install` 时用 `tsc -b vendor/cordis` 把源码编译到各包的 `lib/`（JS 和类型声明），别的包用的是编译结果。原因是 cordis 的源码里有只当类型用、却没标 `type` 的导入，也有不能直接擦除的语法：原样交给我们严格的类型检查会报错，也不能直接在 Node 里跑。

`vendor/` 不参加我们的格式化和 lint，保持上游的写法；类型检查用上游的宽松设置（`vendor/cordis/tsconfig.base.json`）。

## 本地修改

每一处跟上游不同的地方都要记在这里。编号固定，修改不再存在时删掉那一条，编号不复用。下一个新条目是 M3。改了 `src/` 却没更新这份记录，提交时的钩子会拦下。

- **M1 · 各包的 `package.json`**：按本仓库重新生成。保留上游的包名和版本；加上 `private: true`；`exports` 指向编译出的 `lib/index.js` 和 `lib/index.d.ts`；同组包之间的依赖改成 `workspace:*`，原来的可选对等依赖改成普通依赖；去掉 `bin`、`files` 和发布用的字段。`@cordisjs/hmr` 另加 `esbuild` 开发依赖，因为它的 `src/error.ts` 要用 esbuild 的 `BuildFailure` 类型。
- **M2 · 各包的 `tsconfig.json`，以及 `tsconfig.base.json`、`tsconfig.json`**：按本仓库重新生成。编译选项沿用上游（`strict` 打开，但关掉 `noImplicitAny`、`noImplicitThis`、`strictFunctionTypes`），另加 `rewriteRelativeImportExtensions`，把源码里的 `.ts` 导入改写成编译产物里的 `.js`；按项目引用的顺序编译到各包的 `lib/`。

源码（`*/src/`）目前没有任何修改。

## 跟上游同步

1. 在上游仓库记下要同步的提交号。
2. 用 `git archive <提交号> packages/<目录>/src packages/<目录>/README.md` 导出，覆盖对应目录的 `src/` 和 `README.md`。
3. 按上面的「本地修改」逐条重新做一遍；上游已经解决的，删掉对应条目。
4. 更新清单里的版本和提交号。
5. 跑 `pnpm install && pnpm check:all`。
