// 路径栏：选中项（没选中时是当前目录）从根开始的每一段，点一段进那一级；右边写几项、另有几个隐藏
import { formatMessage, type FsSegment } from '@openatelier/sdk';
import type { ReactNode } from 'react';
import { isFolder } from '../models/picker-rows.ts';
import type { PickerState } from '../models/picker-session.ts';
import { formatCount } from './entry-text.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { Glyph, GLYPH } from './picker-icons.tsx';
import styles from './picker.module.css';

const BUTTON_TYPE = 'button';

/** 路径栏的每一段：当前目录的每一级由后台给；选中的是当前目录里的一项时再接上它（界面不拆路径）。 */
function segmentsOf(state: PickerState): readonly FsSegment[] {
  const { segments } = state.listing;
  const row = state.rows.find((each) => each.entry.path === state.selection.focus);
  const isDirectChild = row !== undefined && row.depth === undefined;
  if (state.selection.selected.size !== 1 || !isDirectChild) {
    return segments;
  }
  return [...segments, { label: row.entry.name, path: row.entry.path }];
}

function Count(props: { readonly state: PickerState }): ReactNode {
  const { text, locale } = useTextContext();
  const { listing, shouldShowHidden } = props.state;
  if (listing.status !== 'complete' && listing.status !== 'partial') {
    return null;
  }
  const hidden = shouldShowHidden ? 0 : listing.entries.filter((entry) => entry.hidden).length;
  const shown = formatMessage(text.itemCount, {
    count: formatCount(listing.entries.length - hidden, locale),
  });
  const extra =
    hidden === 0 ? '' : formatMessage(text.hiddenCount, { count: formatCount(hidden, locale) });
  return <span className={styles.pathCount}>{shown + extra}</span>;
}

/** 路径栏。 */
export function PathBar(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const segments = segmentsOf(state);
  const selected = state.rows.find((each) => each.entry.path === state.selection.focus);
  const goTo = (segment: FsSegment): void => {
    const isSelectedFile = selected?.entry.path === segment.path && !isFolder(selected.entry);
    if (!isSelectedFile && segment.path !== state.listing.path) {
      void model.dispatch('enter', { path: segment.path });
    }
  };
  return (
    <div className={styles.pathBar}>
      <span className={styles.pathSegments}>
        {segments.map((segment, index) => (
          <span key={segment.path} className={styles.pathStep}>
            {index === 0 ? null : <Glyph name={GLYPH.chevron} className={styles.pathSeparator} />}
            <button
              type={BUTTON_TYPE}
              tabIndex={-1}
              className={styles.pathSegment}
              title={segment.path}
              onClick={() => goTo(segment)}
            >
              {index === 0 ? <Glyph name={GLYPH.disk} /> : null}
              <span className={styles.pathLabel}>{segment.label}</span>
            </button>
          </span>
        ))}
      </span>
      <Count state={state} />
    </div>
  );
}
