/**
 * 插件给测试用的接口（`ctx.testing`，需求 0284）：端到端从页面上的 `openatelierTest.plugins[<插件 id>]` 拿到它，读插件的状态、调
 * 插件的命令；插件的单测从 testkit/page 的夹具拿。只在开发模式、测试构建和单测夹具里有，正式构建里 `ctx.testing` 是 `undefined`，
 * 所以插件写 `ctx.testing?.expose(…)`。
 */
export interface PluginTesting {
  /**
   * 把给测试用的接口交给内核；回撤掉的函数。插件停了（含起到一半作废）跟着撤。
   * @throws 这个插件已经交着一份时：先撤再交
   */
  expose(api: object): () => void;
}

declare module 'cordis' {
  interface Context {
    testing: PluginTesting | undefined;
  }
}
