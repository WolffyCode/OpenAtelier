# 示例第三方渲染器（测试用）

按插件的目录结构写的第三方渲染器包，插件 id 是 `alice.demo-renderers`（不是 `openatelier.` 开头，所以算第三方）。用来验证渲染器登记表（需求 0026）：第三方插件只经 `@openatelier/sdk`、`@openatelier/ui` 就能替换某一类条目的显示、新增待处理请求的渲染器、往输入区加控件，出错时只影响那一条。

| 登记的东西                      | 用来验证                                                                 |
| ------------------------------- | ------------------------------------------------------------------------ |
| `alice.demo-renderers/edit`     | 装上就替换 `tool.edit` 的显示；改的文件名以 `.boom` 结尾时它画的时候抛错 |
| `alice.demo-renderers/question` | 新增 `request.question` 的渲染器，点按钮经框架给的 `answer` 交回答       |
| `alice.demo-renderers/template` | 往工具栏加一个按钮，点了经框架给的 `insertText` 往输入框插一段文字       |
