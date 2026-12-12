import { type WindowEdge } from '@openatelier/ui';
import { readLocalPref, writeLocalPref, type ReportPrefError } from '../local-prefs.ts';
import { DEFAULT_ISLAND_PLACEMENT, type IslandPlacement } from './island-geometry.ts';

// 浮岛停在哪记在这台电脑上，所有画布共用（设计第 10.2 节）
const PLACEMENT_PREF = 'island-placement';
const EDGES: ReadonlySet<string> = new Set<WindowEdge>(['top', 'bottom', 'left', 'right']);
const MIN_RATIO = 0;
const MAX_RATIO = 1;

function isIslandEdge(value: unknown): value is WindowEdge {
  return typeof value === 'string' && EDGES.has(value);
}

function parsePlacement(stored: unknown): IslandPlacement | undefined {
  if (typeof stored !== 'object' || stored === null) {
    return undefined;
  }
  const edge: unknown = Reflect.get(stored, 'edge');
  const ratio: unknown = Reflect.get(stored, 'ratio');
  const isRatio =
    typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= MIN_RATIO && ratio <= MAX_RATIO;
  if (!isIslandEdge(edge) || !isRatio) {
    return undefined;
  }
  return { edge, ratio };
}

/** 这台电脑上记的浮岛位置；没记过、记的认不出来就是默认的右下角。 */
export function readIslandPlacement(report: ReportPrefError): IslandPlacement {
  return readLocalPref(PLACEMENT_PREF, parsePlacement, report) ?? DEFAULT_ISLAND_PLACEMENT;
}

/** 记下浮岛位置。 */
export function saveIslandPlacement(placement: IslandPlacement, report: ReportPrefError): void {
  writeLocalPref(PLACEMENT_PREF, placement, report);
}
