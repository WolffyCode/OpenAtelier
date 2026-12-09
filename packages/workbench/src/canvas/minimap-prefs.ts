import { readLocalPref, writeLocalPref, type ReportPrefError } from '../local-prefs.ts';

// 小地图开着没有记在这台电脑上，所有画布共用（设计第 3.6 节）
const MINIMAP_SHOWN_PREF = 'minimap-shown';

function parseShown(stored: unknown): boolean | undefined {
  return typeof stored === 'boolean' ? stored : undefined;
}

/** 这台电脑上记的小地图开关；没记过、记的认不出来就是默认开着。 */
export function readMinimapShown(report: ReportPrefError): boolean {
  return readLocalPref(MINIMAP_SHOWN_PREF, parseShown, report) ?? true;
}

/** 记下小地图开着没有。 */
export function saveMinimapShown(isShown: boolean, report: ReportPrefError): void {
  writeLocalPref(MINIMAP_SHOWN_PREF, isShown, report);
}
