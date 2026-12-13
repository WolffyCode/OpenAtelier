/**
 * 设置的口子（需求 0270）：插件在清单 `contributes.settingsTabs` 里往设置挂页，打包给它的 `requires.extensionPoints` 自动补上这个
 * 口子。口子的名字、版本只写在设置的源清单里，这里读它，不另抄一份。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sourceManifestSchema } from '@openatelier/protocol';

const SETTINGS_MANIFEST = fileURLToPath(
  new URL('../../plugins/settings/plugin.json', import.meta.url),
);
// 设置开的口子里，往设置挂页的那一个
const PAGES_POINT_NAME = 'pages';

/** 设置挂页的口子：名字、版本，开它的插件（设置）的 id。 */
export interface SettingsPagesPoint {
  readonly name: string;
  readonly version: string;
  readonly ownerId: string;
}

/**
 * 读仓库里设置的源清单，找它开的挂页的口子。
 * @throws 设置的源清单读不出、不合第 2 版、没开这个口子时
 */
export function readSettingsPagesPoint(): SettingsPagesPoint {
  const manifest = sourceManifestSchema.parse(JSON.parse(readFileSync(SETTINGS_MANIFEST, 'utf8')));
  const name = `${manifest.id}/${PAGES_POINT_NAME}`;
  const point = manifest.provides?.extensionPoints?.find((each) => each.name === name);
  if (point === undefined) {
    throw new Error(`设置的源清单里没有开口子 ${name}`);
  }
  return { name, version: point.version, ownerId: manifest.id };
}
