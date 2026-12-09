// 记在这台电脑上的界面偏好（需求 0195）：浮岛停在哪，以后还有小地图开关。所有画布共用，不跟画布布局一起存。
// 存在 localStorage：要在画第一帧之前同步读到，不然浮岛先画在默认位置再跳过去；IndexedDB 只能异步读

const KEY_PREFIX = 'openatelier.workbench/';

/** 读写出错时记一条：传 `runtime.reportError`。读写失败都不往上抛，只是这次打开记不住。 */
export type ReportPrefError = (message: string, error: unknown) => void;

/**
 * 读一项偏好。没存过、读不出来、或者 `parse` 认不出来（格式变了、被改坏了）都是 `undefined`，由调用方用默认值；
 * 认不出来的不做兼容，当没有（主人 2026-12-09 定：不兼容旧数据）。
 */
export function readLocalPref<Value>(
  name: string,
  parse: (stored: unknown) => Value | undefined,
  report: ReportPrefError,
): Value | undefined {
  let text: string | null;
  try {
    text = localStorage.getItem(`${KEY_PREFIX}${name}`);
  } catch (error) {
    // 页面禁了本地存储（隐私模式、沙箱）：用默认值照样能用
    report(`界面偏好「${name}」读不出来，用默认值`, error);
    return undefined;
  }
  if (text === null) {
    return undefined;
  }
  try {
    return parse(JSON.parse(text));
  } catch (error) {
    report(`界面偏好「${name}」不是合法的 JSON，当没存过`, error);
    return undefined;
  }
}

/** 记一项偏好。写不进去（禁了本地存储、存满了）记一条：这次打开照样能用，只是下次打开记不住。 */
export function writeLocalPref(name: string, value: unknown, report: ReportPrefError): void {
  try {
    localStorage.setItem(`${KEY_PREFIX}${name}`, JSON.stringify(value));
  } catch (error) {
    report(`界面偏好「${name}」没存上，只在这次打开里记着`, error);
  }
}
