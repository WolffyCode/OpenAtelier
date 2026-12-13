import { formatMessage } from '@openatelier/sdk';
import {
  KeyCap,
  SettingsPane,
  SettingsTable,
  SettingsTableRow,
  SettingsTitle,
  subtleScrollbar,
  joinClassNames,
  useText,
} from '@openatelier/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { messages } from './messages.ts';
import { splitByWords, type SearchHit } from './settings-search.ts';
import styles from './settings.module.css';

const REGION_ROLE = 'region';
const STATUS_ROLE = 'status';
const ROW_SELECTOR = '[data-settings-row]';
const PLAIN_BUTTON = 'button';

// 同一块里名字、位置都一样的两项也要分得开
function hitKey(hit: SearchHit, index: number): string {
  return `${hit.unit.entryId} ${index}`;
}

function Highlighted(props: {
  readonly text: string;
  readonly words: readonly string[];
}): ReactNode {
  let offset = 0;
  return splitByWords(props.text, props.words).map((part) => {
    const key = offset;
    offset += part.text.length;
    return part.isMatch ? <mark key={key}>{part.text}</mark> : <span key={key}>{part.text}</span>;
  });
}

/** 结果表：名字、在哪、右边的字（快捷键的键）；键盘挑中的那项标出来。 */
function ResultsTable(props: {
  readonly words: readonly string[];
  readonly hits: readonly SearchHit[];
  readonly pickedIndex: number;
  readonly onGo: (hit: SearchHit) => void;
}): ReactNode {
  const { hits, words, pickedIndex } = props;
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.searchResults} />
      <SettingsTable
        label={text.searchResults}
        columns={[text.resultSetting, text.resultPlace, text.resultValue]}
      >
        {hits.map((hit, index) => (
          <SettingsTableRow key={hitKey(hit, index)} isCurrent={index === pickedIndex}>
            <td>
              <button type={PLAIN_BUTTON} className={styles.hit} onClick={() => props.onGo(hit)}>
                <Highlighted text={hit.title} words={words} />
              </button>
            </td>
            <td className={styles.hitPlace}>{hit.place}</td>
            <td>
              {hit.detail === '' ? null : (
                <KeyCap>
                  <Highlighted text={hit.detail} words={words} />
                </KeyCap>
              )}
            </td>
          </SettingsTableRow>
        ))}
      </SettingsTable>
    </SettingsPane>
  );
}

/** 搜索结果（需求 0270）：在右边占一层的地方；`pickedIndex` 是键盘挑中的那项，挑到哪滚到哪。 */
export function SettingsResults(props: {
  readonly query: string;
  readonly words: readonly string[];
  readonly hits: readonly SearchHit[];
  readonly pickedIndex: number;
  readonly onGo: (hit: SearchHit) => void;
}): ReactNode {
  const { hits, pickedIndex } = props;
  const text = useText(messages);
  const areaRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const rows = areaRef.current?.querySelectorAll(ROW_SELECTOR);
    rows?.[pickedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [pickedIndex]);
  return (
    <section
      ref={areaRef}
      role={REGION_ROLE}
      aria-label={text.searchResults}
      className={joinClassNames(styles.layerScroll, subtleScrollbar)}
    >
      {hits.length === 0 ? (
        <p className={styles.nothing} role={STATUS_ROLE}>
          {formatMessage(text.nothingFound, { query: props.query.trim() })}
        </p>
      ) : (
        <ResultsTable {...props} />
      )}
    </section>
  );
}
