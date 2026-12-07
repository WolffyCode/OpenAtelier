// 文件和文件夹用 Material Icon Theme 的哪个图标。查法照 VS Code 的文件图标主题：完整文件名 → 从长到短的各级扩展名
// （`foo.spec.ts` 先查 `spec.ts` 再查 `ts`）→ 默认图标；文件夹按名字，收起、展开各一张。名字一律按小写查

/** 图标主题清单里查表要用的几张表（键已经转成小写），和三种默认图标。值是图标 id。`iconFiles` 是图标 id 对应的 SVG 文件名。 */
export interface IconTables {
  readonly iconFiles: ReadonlyMap<string, string>;
  readonly fileNames: ReadonlyMap<string, string>;
  readonly fileExtensions: ReadonlyMap<string, string>;
  readonly folderNames: ReadonlyMap<string, string>;
  readonly folderNamesExpanded: ReadonlyMap<string, string>;
  readonly file: string;
  readonly folder: string;
  readonly folderExpanded: string;
}

/** 图标主题清单（`material-icons.json`）里用得到的那几项。 */
export interface IconManifest {
  readonly iconDefinitions: Readonly<Record<string, { readonly iconPath: string }>>;
  readonly fileNames: Readonly<Record<string, string>>;
  readonly fileExtensions: Readonly<Record<string, string>>;
  readonly folderNames: Readonly<Record<string, string>>;
  readonly folderNamesExpanded: Readonly<Record<string, string>>;
  readonly file: string;
  readonly folder: string;
  readonly folderExpanded: string;
}

const EXTENSION_MARK = '.';
// 清单里图标的路径写成 `./../icons/<文件名>`，只用最后的文件名
const PATH_SEPARATOR = '/';

function lowerKeys(table: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(Object.entries(table).map(([key, icon]) => [key.toLowerCase(), icon]));
}

// 有几十个图标是别的图标换了颜色，文件名是 `<id>.clone.svg`，不能按 id 拼文件名
function iconFilesOf(manifest: IconManifest): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(manifest.iconDefinitions).map(([iconId, definition]) => [
      iconId,
      definition.iconPath.slice(definition.iconPath.lastIndexOf(PATH_SEPARATOR) + 1),
    ]),
  );
}

/** 把清单整理成查表：键转成小写，记下每个图标的文件名。 */
export function iconTablesOf(manifest: IconManifest): IconTables {
  return {
    iconFiles: iconFilesOf(manifest),
    fileNames: lowerKeys(manifest.fileNames),
    fileExtensions: lowerKeys(manifest.fileExtensions),
    folderNames: lowerKeys(manifest.folderNames),
    folderNamesExpanded: lowerKeys(manifest.folderNamesExpanded),
    file: manifest.file,
    folder: manifest.folder,
    folderExpanded: manifest.folderExpanded,
  };
}

/** 一个文件用哪个图标。 */
export function fileIconOf(name: string, tables: IconTables): string {
  const lower = name.toLowerCase();
  const byName = tables.fileNames.get(lower);
  if (byName !== undefined) {
    return byName;
  }
  // 第一段是名字本身，不算扩展名；点开头的名字（`.bashrc`）第一段是空的，后面照样当扩展名查（VS Code 也这样）
  const parts = lower.split(EXTENSION_MARK);
  for (let start = 1; start < parts.length; start += 1) {
    const byExtension = tables.fileExtensions.get(parts.slice(start).join(EXTENSION_MARK));
    if (byExtension !== undefined) {
      return byExtension;
    }
  }
  return tables.file;
}

/** 一个文件夹用哪个图标：收起、展开各一张。 */
export function folderIconOf(name: string, isExpanded: boolean, tables: IconTables): string {
  const lower = name.toLowerCase();
  if (isExpanded) {
    return tables.folderNamesExpanded.get(lower) ?? tables.folderExpanded;
  }
  return tables.folderNames.get(lower) ?? tables.folder;
}
