import { formatMessage } from '@openatelier/sdk';
import {
  KeyCap,
  SettingsPane,
  SettingsSection,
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

/** 结果一组：每项一行，名字、下面写在哪、右边的字（快捷键的键）；点一行跳过去，键盘挑中的那项标出来。 */
function ResultRows(props: {
  readonly words: readonly string[];
  readonly hits: readonly SearchHit[];
  readonly pickedIndex: number;
  readonly onGo: (hit: SearchHit) => void;
}): ReactNode {
  const { hits, words, pickedIndex } = props;
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsSection title={text.searchResults}>
        {hits.map((hit, index) => (
          <button
            key={hitKey(hit, index)}
            type={PLAIN_BUTTON}
            className={styles.hit}
            data-settings-row
            aria-current={index === pickedIndex ? true : undefined}
            onClick={() => props.onGo(hit)}
          >
            <span className={styles.hitText}>
              {/* 名字拆成命中、没命中的几段，包一层才排在同一行（需求 0300：原来每段各占一行） */}
              <span className={styles.hitTitle}>
                <Highlighted text={hit.title} words={words} />
              </span>
              <span className={styles.hitPlace}>{hit.place}</span>
            </span>
            {hit.detail === '' ? null : (
              <KeyCap>
                <Highlighted text={hit.detail} words={words} />
              </KeyCap>
            )}
          </button>
        ))}
      </SettingsSection>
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
        <ResultRows {...props} />
      )}
    </section>
  );
}
