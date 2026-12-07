// 目录树卡空着时「最近打开」的那一块（需求 0087，照 openidea 的欢迎页）：头像加名字、路径、多久以前，点一下就打开，
// 悬停出 × 能从列表里去掉；一个都没有时不出这一块
import { formatMessage, relativeTimeOf } from '@openatelier/sdk';
import { IconButton, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { RecentFolder } from '../models/recent-folders.ts';
import styles from './files.module.css';
import type { FileTreeHandle } from './tree-list.tsx';

type Text = ReturnType<typeof messages.pick>;

const BUTTON_TYPE = 'button';
const REMOVE_ICON = 'x';
// 头像的底色按名字挑一个卡片颜色，同一个名字每次一样
const AVATAR_COLORS = [
  'var(--oa-card-blue)',
  'var(--oa-card-green)',
  'var(--oa-card-purple)',
  'var(--oa-card-orange)',
  'var(--oa-card-teal)',
  'var(--oa-card-pink)',
] as const;
const FIRST_CHARACTER = 1;

function avatarColorOf(name: string): string {
  const code = name.codePointAt(0) ?? 0;
  return AVATAR_COLORS[code % AVATAR_COLORS.length] ?? AVATAR_COLORS[0];
}

function openedAgoOf(openedAt: string, nowMs: number, text: Text): string {
  const relative = relativeTimeOf(openedAt, nowMs);
  if (relative.unit === 'justNow') {
    return text.openedJustNow;
  }
  if (relative.unit === 'yesterday') {
    return text.openedYesterday;
  }
  const templates: Readonly<Record<typeof relative.unit, string>> = {
    minutes: text.openedMinutesAgo,
    hours: text.openedHoursAgo,
    days: text.openedDaysAgo,
  };
  return formatMessage(templates[relative.unit], { count: relative.count });
}

function RecentItem(props: {
  readonly model: FileTreeHandle;
  readonly recent: RecentFolder;
  readonly nowMs: number;
}): ReactNode {
  const { model, recent, nowMs } = props;
  const text = useText(messages);
  return (
    <li className={styles.recentItem}>
      <button
        type={BUTTON_TYPE}
        className={styles.recentOpen}
        title={recent.path}
        onClick={() => void model.dispatch('openFolder', { path: recent.path })}
      >
        <span className={styles.recentAvatar} style={{ background: avatarColorOf(recent.name) }}>
          {recent.name.slice(0, FIRST_CHARACTER).toUpperCase()}
        </span>
        <span className={styles.recentText}>
          <span className={styles.recentName}>{recent.name}</span>
          <span className={styles.recentPath}>{recent.path}</span>
        </span>
        <span className={styles.recentTime}>{openedAgoOf(recent.openedAt, nowMs, text)}</span>
      </button>
      <IconButton
        className={styles.recentRemove}
        icon={REMOVE_ICON}
        label={formatMessage(text.removeRecent, { name: recent.name })}
        onClick={() => void model.dispatch('forgetRecentFolder', { path: recent.path })}
      />
    </li>
  );
}

/** 「最近打开」：最多 5 个，新的在前；一个都没有时什么都不画。 */
export function RecentFolders(props: {
  readonly model: FileTreeHandle;
  readonly recents: readonly RecentFolder[];
}): ReactNode {
  const { model, recents } = props;
  const text = useText(messages);
  // 卡空着时算一次「现在」就够了，不用一直走
  const [nowMs] = useState(() => Date.now());
  if (recents.length === 0) {
    return null;
  }
  return (
    <section className={styles.recents} aria-label={text.recentFolders}>
      <div className={styles.recentsTitle}>{text.recentFolders}</div>
      <ul className={styles.recentList}>
        {recents.map((recent) => (
          <RecentItem key={recent.path} model={model} recent={recent} nowMs={nowMs} />
        ))}
      </ul>
    </section>
  );
}
