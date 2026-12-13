# 0296 打安装包带种子时，冒烟收尾删不掉只读的插件目录

> **状态：** 已完成
> **分支：** `fix/package-smoke-seeds`

## 背景

`pnpm package:app --seeds <目录>`（安装包带插件包，需求 0268）不跳冒烟时每次都失败，最后一行是：

```text
打包失败：ENOTEMPTY, Directory not empty: '…/T/openatelier-smoke-…'
```

打包检查、打 zip 都过了，挂在第 7 步无窗口冒烟的收尾；这个错在汇总冒烟结果之前抛出，打好的 zip 跟着被删掉，冒烟留下的临时数据目录里剩 `plugins/store/<插件>/<版本>/`。2026-12-13 在本机给主人打带设置种子的 alpha 试用包时撞上。发布流水线的 build 作业跑的就是这条命令（带 `--seeds`、不跳冒烟），所以下一次发 beta 也会挂在这里。0268 以后还没有真发过带种子的包，之前的测试包都带 `--skip-smoke` 打，没人碰到过。

## 根因

冒烟用临时数据目录打开打好的应用。带种子的包第一次打开时，host 把种子装进插件仓，装好的版本目录照插件仓的规矩设成只读：目录 555、文件 444（`packages/host-core/src/plugins/store/plugin-store.ts` 的 `makeReadOnly`），防的是装好的插件被改。冒烟收尾直接 `rmSync(home, { recursive: true, force: true })`，删不掉只读目录里的文件，报 `ENOTEMPTY`（Node 先删子项失败，再删目录时目录不空）。空壳包（`--without-seeds`）不装任何插件，插件仓里没有只读目录，所以以前一直没挂。

## 修法

冒烟收尾改用 testkit 的 `removePluginHome`。它先 `chmod -R u+rwx` 再删、删到一半遇到 `ENOTEMPTY` 还会重试，就是专门删「装过插件的临时数据目录」的那一份。测试、`test-app-session.ts` 的 `discardScratch` 都用它，现在冒烟也用它，不再另写一份「先放开权限再删」。

**为什么用 testkit，不挪进别的包：**

- 冒烟本身就是一次测试：用临时数据目录起被测的应用，看完删掉。「删掉装过插件的临时数据目录」是 testkit Node 半边的事（[testing.md](../testing.md)：起 host 进程这些只在 Node 里跑的测试帮手），归属本来就在那里。
- `scripts/` 本来就依赖 testkit：`scripts/release/test-app-session.ts` 就是从 `@openatelier/testkit/node` 拿的 `removePluginHome`。根 `package.json` 的 `devDependencies` 里有 `@openatelier/testkit`，依赖门禁不管 `scripts/` 引哪个包。发布流水线的 build 作业照常 `pnpm install --frozen-lockfile`，工作区的包都在。
- 不挪进 `host-core`：插件仓自己的 `makeWritable` 是私有的，只在挪进废纸篓、清孤儿之前解除单个版本目录的只读。为了删测试的临时目录把它做成公开接口，等于给正式的包加一个测试用的口子；而且 testkit 的那些调用方都得跟着改，超出这次的范围。

为了能单独测，冒烟从 `scripts/release/package-app.ts` 原样挪进 `scripts/release/package-smoke.ts`，导出 `smokeTestApp(appPath, appName)`（原来要整个 `AppBuildInfo`，其实只用了应用名）。逻辑除收尾这一行以外没改。

**不在这次范围里：** `host-core` 有几处单测（`plugin-store.test.ts`、`plugin-startup.test.ts`、`plugin-candidates.test.ts`、`remove-delisted.test.ts`、`seeds/seeds-testing.ts`）各自内联写了 `chmod -R u+rwx`，是以前就有的，这次不动。

## 验收标准

- [x] 冒烟收尾删得掉 host 设成只读的插件版本目录：用假应用测（它照 host 的样子写 `host.lock`、把插件仓的版本目录设成 555、文件设成 444，收到 SIGTERM 就退），冒烟正常结束、临时数据目录不在了；路径带中文和空格。
- [x] 这条测试在修之前会挂（`ENOTEMPTY`），修之后过；去掉 `removePluginHome` 里的放开权限、或者去掉收尾的删除，都会挂。
- [x] 带 `--seeds`、不跳冒烟实打一次 alpha 包：冒烟通过，zip 留着。
- [x] `package-app.ts` 里不再有冒烟的代码，也没有第二份「先放开权限再删」。

## 验收记录

| 验收标准                      | 怎么验的                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 冒烟收尾删得掉只读的版本目录  | `scripts/release/package-smoke.test.ts`「带种子的包冒烟：host 把插件仓的版本目录设成只读，收尾照样把临时数据目录删干净（需求 0296）」：假应用在 `应用 程序/假的 应用.app` 下                                                                                                                                                                      |
| 修之前挂、修之后过、变异会挂  | 修之前（收尾还是 `rmSync`）跑这条：`Error: ENOTEMPTY, Directory not empty: '…/openatelier-smoke-…'`，跟实打时的报错一样；修之后过。变异一：去掉 `removePluginHome` 里的 `chmod -R u+rwx`，挂在 `EACCES: permission denied, unlink '…/0.1.0-beta/page.js'`；变异二：去掉收尾的删除，挂在「临时数据目录还在」                                       |
| 带种子、不跳冒烟实打 alpha 包 | 在 909f03d2 上用本机现生成的测试钥匙（`--p12`、`--signing-config`）签设置插件、写种子，`pnpm package:app --seeds <目录>` 不带 `--skip-smoke`：带上 `openatelier.settings 0.5.0-alpha+909f03d2`，打包检查全过，「无窗口冒烟」过了，打出 `1.17.1-alpha+909f03d2` 的 zip（123.6 MB）；系统临时目录里没留下 `openatelier-smoke-*`，包里起的进程都停了 |
| 冒烟的代码只有一份            | 看 diff：`package-app.ts` 里冒烟的函数和常量都挪进了 `package-smoke.ts`，收尾调 testkit 的 `removePluginHome`                                                                                                                                                                                                                                     |
| 快检、合并门槛                | `pnpm check:quick` 在分支上跑；合并前在分支上跑 `pnpm check:merge`，合并钩子核对                                                                                                                                                                                                                                                                  |
