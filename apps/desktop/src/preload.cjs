// Mac 客户端窗口的 preload：把主进程拉起或接上的本机 host 交给页面（需求 0037），把页面从配置里拿到的快捷键交给主进程（需求 0052），
// 把页面贴完外观后的外框色交给主进程当窗口底色（需求 0103），软件更新的装、退回和「工作台起来了」（需求 0226），
// 在访达里显示应用、打开 release 页面和应用菜单要打开更新面板的通知（需求 0227）。
// 窗口开着沙箱，preload 只能是 CommonJS、只能用 electron 的 contextBridge 和 ipcRenderer，引不了仓库里的 TS：
// 页面上的名字和形状照 apps/web/src/desktop-bridge.ts 的 LocalHostSource、KeyboardReceiver、WindowReceiver、AppUpdateBridge，
// 通道名照 main.ts，改了要一起改。
const { contextBridge, ipcRenderer } = require('electron');

const LOCAL_HOST_CHANNEL = 'openatelier:local-host';
const LOCAL_HOST_CHANGED_CHANNEL = 'openatelier:local-host-changed';
const SHORTCUT_OVERRIDES_CHANNEL = 'openatelier:shortcut-overrides';
const WINDOW_BACKGROUND_CHANNEL = 'openatelier:window-background';
const APP_UPDATE_INSTALL_CHANNEL = 'openatelier:app-update-install';
const APP_UPDATE_SWAP_BACK_CHANNEL = 'openatelier:app-update-swap-back';
const WORKBENCH_READY_CHANNEL = 'openatelier:workbench-ready';
const APP_UPDATE_REVEAL_CHANNEL = 'openatelier:app-update-reveal-app';
const APP_UPDATE_RELEASES_CHANNEL = 'openatelier:app-update-open-releases';
const APP_UPDATE_OPEN_PANEL_CHANNEL = 'openatelier:app-update-open-panel';

contextBridge.exposeInMainWorld('openatelierLocalHost', {
  current: () => ipcRenderer.invoke(LOCAL_HOST_CHANNEL),
  onChange: (listener) => {
    const forward = (_event, endpoint) => listener(endpoint);
    ipcRenderer.on(LOCAL_HOST_CHANGED_CHANNEL, forward);
    return () => ipcRenderer.off(LOCAL_HOST_CHANGED_CHANNEL, forward);
  },
});

contextBridge.exposeInMainWorld('openatelierKeyboard', {
  setOverrides: (overrides) => ipcRenderer.send(SHORTCUT_OVERRIDES_CHANNEL, overrides),
});

contextBridge.exposeInMainWorld('openatelierWindow', {
  setBackgroundColor: (color) => ipcRenderer.send(WINDOW_BACKGROUND_CHANNEL, color),
});

contextBridge.exposeInMainWorld('openatelierAppUpdate', {
  install: (version) => ipcRenderer.invoke(APP_UPDATE_INSTALL_CHANNEL, version),
  swapBack: () => ipcRenderer.invoke(APP_UPDATE_SWAP_BACK_CHANNEL),
  // 两个都不收参数：显示哪个包、打开哪个地址由主进程定
  revealApp: () => ipcRenderer.send(APP_UPDATE_REVEAL_CHANNEL),
  openReleasesPage: () => ipcRenderer.send(APP_UPDATE_RELEASES_CHANNEL),
  onOpenPanel: (listener) => {
    const forward = () => listener();
    ipcRenderer.on(APP_UPDATE_OPEN_PANEL_CHANNEL, forward);
    return () => ipcRenderer.off(APP_UPDATE_OPEN_PANEL_CHANNEL, forward);
  },
  reportWorkbenchReady: () => ipcRenderer.send(WORKBENCH_READY_CHANNEL),
});
