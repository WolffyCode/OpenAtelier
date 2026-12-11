// 三种看法里每一项都有的几样：名字（搜索命中的字高亮）、调用方标的原因、行的状态
import { joinClassNames, useDisplayText } from '@openatelier/ui';
import type { DisplayText } from '@openatelier/sdk';
import type { ReactNode } from 'react';
import type { NameHit } from '../models/name-match.ts';
import type { PickerRow } from '../models/picker-rows.ts';
import styles from './picker.module.css';

/** 名字，命中搜索词的那一段高亮；位置按 NFC 写法算（0028），所以显示 NFC 写法。 */
export function EntryName(props: {
  readonly name: string;
  readonly hit?: NameHit | undefined;
  readonly className?: string | undefined;
}): ReactNode {
  const { hit } = props;
  const className = joinClassNames(styles.nameText, props.className);
  if (hit === undefined) {
    return <span className={className}>{props.name}</span>;
  }
  const name = props.name.normalize('NFC');
  return (
    <span className={className}>
      {name.slice(0, hit.start)}
      <mark className={styles.hit}>{name.slice(hit.start, hit.end)}</mark>
      {name.slice(hit.end)}
    </span>
  );
}

/** 调用方标的不能选的原因（「已在这棵树里」）。 */
export function ReasonTag(props: { readonly reason: DisplayText | undefined }): ReactNode {
  const display = useDisplayText();
  if (props.reason === undefined) {
    return null;
  }
  return <span className={styles.tag}>{display(props.reason)}</span>;
}

/** 行上除了选中以外的记号：被剪切了、还没贴的（变淡），右键菜单正对着的（画一圈）。 */
export interface RowMarks {
  readonly cut: ReadonlySet<string>;
  readonly menuTargets: ReadonlySet<string>;
}

/** 一项按记号加的样式；三种看法里一样。 */
export function markClass(path: string, marks: RowMarks): string {
  return joinClassNames(
    marks.cut.has(path) && styles.cut,
    marks.menuTargets.has(path) && styles.menuTarget,
  );
}

/** 一行按状态加的样式：选中、点不中、隐藏文件。 */
export function rowStateClass(row: PickerRow, isSelected: boolean): string {
  return joinClassNames(
    isSelected && styles.selected,
    !row.canClick && styles.unclickable,
    row.entry.hidden && styles.hiddenEntry,
  );
}
