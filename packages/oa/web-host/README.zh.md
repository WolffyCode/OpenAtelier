# OpenAtelier 网页宿主

[English](README.md) | 中文

源码启动器通过 `@openatelier/identity` 设置渠道和专用数据目录，然后在仓库根目录用该环境运行 `node --import tsx/esm packages/oa/web-host/start.ts --profile web --host 127.0.0.1 --port 0 --no-open`。把零换成指定端口可让浏览器在每次启动时使用同一个源。

本包的清单声明了宿主安装的依赖。网页配置先加载基础包、网页应用和 OpenAtelier 界面，再加载用户扩展和设置。首次启动会替换临时界面包的登记，即使包管理器已经清掉其文件也能升级。升级只改启用的包列表。重新加载时三层内置配置缺一不可。
