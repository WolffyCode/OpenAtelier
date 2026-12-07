# 示例插件：demo-backend

带后台半的示例第三方插件（需求 0107），是第二个用 `ctx.remote` 的插件，也是第一个服务名带插件 id 的：后台半在 host 上提供
`alice.demo-backend/counter`（方法 `increment` 加一，话题 `count` 推当前的数），两半之间的契约在 `src/shared/`，契约级别
写在 `plugin.json` 的 `contract`。

host 的契约测试经 `apps/host/src/testing/plugin-lab-host.ts` 把它当第三方插件从这个目录装上，测装卸、停用后服务撤掉、
服务名归属。
