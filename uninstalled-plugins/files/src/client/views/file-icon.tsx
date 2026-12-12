// Material Icon Theme 的图标：每个 SVG 构建时拷成单独的资源文件，用到哪个浏览器才去取哪个；查表的清单用到时才加载
import { useSyncExternalStore, type ReactNode } from 'react';
import { fileIconOf, folderIconOf, iconTablesOf, type IconTables } from '../models/file-icons.ts';
import styles from './files.module.css';

// 键是 `./<SVG 文件名>`，值是构建后的地址
const ICON_URLS = import.meta.glob<string>('./*.svg', {
  base: '../../../node_modules/material-icon-theme/icons',
  query: '?no-inline',
  import: 'default',
  eager: true,
});

const ICON_SIZE = 16;
const NO_ALT = '';

let tables: IconTables | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadTables(): void {
  loading ??= import('material-icon-theme/dist/material-icons.json').then(
    ({ default: manifest }) => {
      tables = iconTablesOf(manifest);
      listeners.forEach((listener) => listener());
    },
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  loadTables();
  return () => listeners.delete(listener);
}

/** 查表的清单：第一次用时开始加载，加载好了重画；没加载好时是 `null`。 */
function useIconTables(): IconTables | null {
  return useSyncExternalStore(subscribe, () => tables);
}

function urlOf(iconId: string, iconTables: IconTables): string | undefined {
  const file = iconTables.iconFiles.get(iconId);
  return file === undefined ? undefined : ICON_URLS[`./${file}`];
}

/** 一项的图标：文件按名字和扩展名，文件夹按名字分收起、展开。清单还没加载好时先空着同样大的位置。 */
export function FileIcon(props: {
  readonly name: string;
  readonly isFolder: boolean;
  readonly isExpanded: boolean;
}): ReactNode {
  const iconTables = useIconTables();
  if (iconTables === null) {
    return <span className={styles.iconSlot} />;
  }
  const iconId = props.isFolder
    ? folderIconOf(props.name, props.isExpanded, iconTables)
    : fileIconOf(props.name, iconTables);
  return (
    <img
      className={styles.iconSlot}
      src={urlOf(iconId, iconTables) ?? urlOf(iconTables.file, iconTables)}
      width={ICON_SIZE}
      height={ICON_SIZE}
      alt={NO_ALT}
      draggable={false}
    />
  );
}
