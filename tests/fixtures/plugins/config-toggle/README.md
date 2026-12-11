# 配置开关夹具

个人插件夹具：`shared` 里声明配置分类 `alice.config-toggle`，前端部分登记一张配置卡（`alice.config-toggle/config`），验证第三方插件的配置落盘、手改同步、写核心分类被拒。

- 测试构建把它的前端部分编进页面（`../test-build.json`）。
- 要它配置分类的 host（`apps/host` 的配置服务测试、设置的端到端）经 testkit 的 `startHostWithPlugins` 现打包、放进插件仓。

原来在卡片契约夹具 `test-cards` 里；需求 0252 起 `test-cards` 只编进测试构建、不打包，配置这一块挪到这里，好照真的路打包放进 host。
