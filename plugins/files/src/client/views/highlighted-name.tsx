// 名字里命中的字标出来：目录树搜着时的行、⌘P 的结果都用它（需求 0078、0092）
import type { ReactNode } from 'react';
import styles from './files.module.css';

/** 名字里命中的字（⌘F、⌘P 搜索时）标出来。 */
export function HighlightedName(props: {
  readonly name: string;
  readonly hits: readonly number[];
}): ReactNode {
  const { name, hits } = props;
  if (hits.length === 0) {
    return <span className={styles.name}>{name}</span>;
  }
  // host 给的位置按字符串下标算（跟 JS 的下标一样），按下标切成命中、没命中的几段
  const hitSet = new Set(hits);
  const parts: { text: string; isHit: boolean }[] = [];
  let start = 0;
  for (let at = 1; at <= name.length; at += 1) {
    const isRunOver = at === name.length || hitSet.has(at) !== hitSet.has(start);
    if (isRunOver) {
      parts.push({ text: name.slice(start, at), isHit: hitSet.has(start) });
      start = at;
    }
  }
  return (
    <span className={styles.name}>
      {parts.map((part, index) =>
        part.isHit ? (
          <mark key={index} className={styles.hit}>
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}
