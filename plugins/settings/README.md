# 设置（`plugins/settings`）

系统的设置页签，出厂角色是 `system`（`plugins/bundled.json`）：在设置里排在「系统」一组、不能停用。核心配置分类（`general`、`keybindings`、`models`、`appearance`、`plugins`）的写权限按 `system` 角色给，不是专给设置的（引擎也是 `system`，见 `docs/plugins.md`「插件自己的配置」）；设置经配置写的只有其中的 `general`、`appearance`、`keybindings`，`plugins` 只读、只订（「插件」页签按它显示开关），启用、停用走 `ctx.installedPlugins.setEnabled`（本机 host 的 `plugins.setEnabled`），不用核心分类的写权限。设置页本身的外框、往右开卡、搜索、页签登记表归外壳；这个插件只往 `ctx.settingsTabs` 登记下面四个页签，跟别的插件登记自己的设置页签是同一套写法（`docs/plugins.md`）。

| 页签   | 组件（模型类型 id）                                       | 做什么                                                 |
| ------ | --------------------------------------------------------- | ------------------------------------------------------ |
| 通用   | `openatelier.settings/general`                            | 界面语言、打开时显示哪张画布；「关于」：版本、插件接口 |
| 外观   | `openatelier.settings/appearance`                         | 主题、界面字体和代码字体、字号                         |
| 快捷键 | `openatelier.settings/shortcut-owners`、`/shortcut-group` | 各处的速查，点一处往右开它的表，在表里改键             |
| 插件   | `openatelier.settings/plugins-list`、`/plugin-detail`     | 已安装的插件，启用、停用、重新加载，往右开详情         |

只有前端半（`src/client/`）：模型在 `models/`，视图在 `views/`，文案在 `i18n/`。

## 需求文档

- [0048 设置的壳子，和组件怎么登记自己的设置](../../docs/specs/0048-settings-shell.md)
- [0052 「通用」「快捷键」接上真功能](../../docs/specs/0052-settings-general-shortcuts.md)
- [0081 设置页宽屏：最右边的卡撑满，快捷键一层层往下看](../../docs/specs/0081-settings-wide-layout.md)
- [0104 设置「外观」页签：选主题，改字体和字号](../../docs/specs/0104-appearance-tab.md)
- [0111 设置「插件」页签：已安装](../../docs/specs/0111-installed-plugins-tab.md)
- [0117 设置插件按插件标准做一遍](../../docs/specs/0117-settings-standard.md)
