import { formatMessage } from '@openatelier/sdk';
import {
  KeyCap,
  SettingsLinkRow,
  SettingsPane,
  SettingsSection,
  SettingsTitle,
  useText,
} from '@openatelier/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { CardBox } from '../card/card-box.tsx';
import { messages } from '../messages.ts';
import { CARD_WIDTH_PX } from './settings-geometry.ts';
import { splitByWords, type SearchHit } from './settings-search.ts';
import styles from './settings.module.css';

const CARD_ROLE = 'group';
const STATUS_ROLE = 'status';
const OFF_GRID = { cols: 0, rows: 0 } as const;
const HIT_SELECTOR = '[aria-current]';

// 同一个页签里名字、位置都一样的两项也要分得开
function hitKey(hit: SearchHit, index: number): string {
  return `${hit.tab.id} ${index}`;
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

/** 搜索结果那张卡：每项写着名字、在哪、右边的字；`pickedIndex` 是键盘挑中的那项。 */
export function SettingsResults(props: {
  readonly query: string;
  readonly words: readonly string[];
  readonly hits: readonly SearchHit[];
  readonly pickedIndex: number;
  readonly onGo: (hit: SearchHit) => void;
}): ReactNode {
  const { hits, words, pickedIndex } = props;
  const text = useText(messages);
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const rows = cardRef.current?.querySelectorAll(HIT_SELECTOR);
    rows?.[pickedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [pickedIndex]);
  const list = (
    <SettingsPane>
      <SettingsTitle
        title={text.searchResults}
        aside={formatMessage(text.searchResultCount, { n: hits.length })}
      />
      <SettingsSection>
        {hits.map((hit, index) => (
          <SettingsLinkRow
            key={hitKey(hit, index)}
            title={<Highlighted text={hit.title} words={words} />}
            description={hit.place}
            isCurrent={index === pickedIndex}
            onSelect={() => props.onGo(hit)}
          >
            {hit.detail === '' ? null : (
              <KeyCap>
                <Highlighted text={hit.detail} words={words} />
              </KeyCap>
            )}
          </SettingsLinkRow>
        ))}
      </SettingsSection>
    </SettingsPane>
  );
  const nothing = (
    <p className={styles.nothing} role={STATUS_ROLE}>
      {formatMessage(text.nothingFound, { query: props.query.trim() })}
    </p>
  );
  return (
    <div className={styles.column} style={{ width: CARD_WIDTH_PX.form }} data-settings-column>
      <section
        ref={cardRef}
        role={CARD_ROLE}
        aria-label={text.searchResults}
        tabIndex={-1}
        className={styles.card}
        data-settings-card
      >
        <CardBox cells={OFF_GRID} renderContent={() => (hits.length === 0 ? nothing : list)} />
      </section>
    </div>
  );
}
