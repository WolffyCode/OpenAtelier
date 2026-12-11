import { formatMessage, type JsonValue } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import styles from './content.module.css';

const PLAIN_BUTTON = 'button';
const OPEN_MARK = '▾';
const CLOSED_MARK = '▸';
const COLON = ': ';
// 前两层、项数不多的先展开；一层里先画这么多项，再多点一下
const OPEN_DEPTH = 2;
const OPEN_ENTRIES = 20;
const ENTRIES_PAGE = 100;

function JsonKey(props: { readonly name: string | null }): ReactNode {
  return props.name === null ? null : (
    <>
      <span className={styles.jsonKey}>{props.name}</span>
      {COLON}
    </>
  );
}

interface JsonNodeProps {
  readonly name: string | null;
  readonly value: JsonValue;
  readonly depth: number;
}

function JsonLeaf(props: { readonly name: string | null; readonly value: JsonValue }): ReactNode {
  const { value } = props;
  const isText = typeof value === 'string';
  return (
    <div className={styles.jsonRow}>
      <JsonKey name={props.name} />
      <span className={isText ? styles.jsonString : styles.jsonOther}>
        {isText ? value : JSON.stringify(value)}
      </span>
    </div>
  );
}

function JsonBranch(
  props: JsonNodeProps & { readonly entries: readonly (readonly [string, JsonValue])[] },
): ReactNode {
  const text = useText(messages);
  const { name, value, depth, entries } = props;
  const [isOpen, setOpen] = useState(depth < OPEN_DEPTH && entries.length <= OPEN_ENTRIES);
  const [shownCount, setShownCount] = useState(ENTRIES_PAGE);
  const countText = Array.isArray(value) ? text.jsonItems : text.jsonFields;
  return (
    <div>
      <button
        type={PLAIN_BUTTON}
        className={styles.jsonToggle}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <span className={styles.jsonMark}>{isOpen ? OPEN_MARK : CLOSED_MARK}</span>
        <JsonKey name={name} />
        <span className={styles.jsonCount}>{formatMessage(countText, { n: entries.length })}</span>
      </button>
      {isOpen ? (
        <div className={styles.jsonChildren}>
          {entries.slice(0, shownCount).map(([key, child]) => (
            <JsonNode key={key} name={key} value={child} depth={depth + 1} />
          ))}
          {entries.length > shownCount ? (
            <button
              type={PLAIN_BUTTON}
              className={styles.jsonToggle}
              onClick={() => setShownCount(shownCount + ENTRIES_PAGE)}
            >
              {formatMessage(text.jsonMore, { n: entries.length - shownCount })}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function JsonNode(props: JsonNodeProps): ReactNode {
  const { value } = props;
  const entries = value !== null && typeof value === 'object' ? Object.entries(value) : [];
  return entries.length === 0 ? (
    <JsonLeaf name={props.name} value={value} />
  ) : (
    <JsonBranch {...props} entries={entries} />
  );
}

/** 没有专门样子的数据：按结构一层层展开，每一份上面写它是什么（输入、输出）。 */
export function JsonTree(props: {
  readonly parts: readonly { readonly title: string; readonly value: JsonValue }[];
}): ReactNode {
  return (
    <div className={joinClassNames(styles.json, subtleScrollbar)}>
      {props.parts.map((part) => (
        <div key={part.title}>
          <div className={styles.jsonTitle}>{part.title}</div>
          <JsonNode name={null} value={part.value} depth={0} />
        </div>
      ))}
    </div>
  );
}
