import { formatMessage, type BackgroundWorkItem, type Subagent } from '@openatelier/sdk';
import { Icon, joinClassNames, subtleScrollbar, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { subagentNameOf, tallyOf, type SubagentTally } from '../models/subagents.ts';
import { BackgroundWorkList } from './background-work.tsx';
import { durationText, useNow } from './duration.ts';
import { SubagentMark, subagentElapsedOf } from './subagent-card.tsx';
import styles from './tracks.module.css';

const PLAIN_BUTTON = 'button';
const SUBAGENT_ICON = 'git-fork';
const CHEVRON = 'chevron-right';
const ICON_SIZE = 13;

type TrackId = 'subagents' | 'background';

/** 输入框上沿的一颗：点了在它上面开出列表，再点收起。 */
function TrackPill(props: {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.pill, props.isOpen && styles.open)}
      aria-expanded={props.isOpen}
      onClick={props.onToggle}
    >
      {props.children}
      <span className={styles.chevron}>
        <Icon name={CHEVRON} size={ICON_SIZE} />
      </span>
    </button>
  );
}

/** 子 agent 那一颗的后半句：还有在干的写几个在干，都停了写几个停下，不然就是都干完了。 */
function subagentStateText(tally: SubagentTally, text: ChatText): string {
  if (tally.running > 0) {
    return formatMessage(text.subagentPillBusy, { n: tally.running });
  }
  if (tally.stopped > 0) {
    return formatMessage(text.subagentPillStopped, { n: tally.stopped });
  }
  return text.subagentPillDone;
}

/** 点开子 agent 那一颗：一个一行，写着在干什么、干了多久；有干完的给「收走干完的」。 */
function SubagentPanel(props: {
  readonly subagents: readonly Subagent[];
  readonly onDismiss: (subagentIds: readonly string[]) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { subagents } = props;
  const now = useNow(subagents.some((each) => each.status === 'running'));
  const finishedIds = subagents.filter((each) => each.status !== 'running').map((each) => each.id);
  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <Icon name={SUBAGENT_ICON} size={ICON_SIZE} />
        <b>{text.subagentTitle}</b>
        {finishedIds.length > 0 ? (
          <button
            type={PLAIN_BUTTON}
            className={styles.panelAction}
            onClick={() => props.onDismiss(finishedIds)}
          >
            {text.subagentDismissDone}
          </button>
        ) : null}
      </div>
      <div className={joinClassNames(styles.rows, subtleScrollbar)}>
        {subagents.map((subagent) => {
          const name = subagentNameOf(subagent);
          return (
            <div key={subagent.id} className={styles.row}>
              <SubagentMark status={subagent.status} />
              <span className={styles.rowName}>{name.label ?? text.subagentUnnamed}</span>
              <span className={styles.rowNote}>{name.note ?? ''}</span>
              <span className={styles.rowTime}>
                {durationText(subagentElapsedOf(subagent, now), text)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 输入框上沿一排小药丸（照原型和内部引擎的客户端）：有几个子 agent、几个在干，有几个后台任务在跑。点一颗在上面开出它的列表，
 * 一次只开一个。都没有时整排不出现。子 agent 是这个对话的全部（收走了的除外），后台任务是还在跑的。
 */
export function ComposerTracks(props: {
  readonly subagents: readonly Subagent[];
  readonly onDismissSubagents: (subagentIds: readonly string[]) => void;
  readonly backgroundWork: readonly BackgroundWorkItem[];
  readonly onStopWork: (itemId: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const [open, setOpen] = useState<TrackId | null>(null);
  const { subagents, backgroundWork } = props;
  const hasSubagents = subagents.length > 0;
  const hasWork = backgroundWork.length > 0;
  if (!hasSubagents && !hasWork) {
    return null;
  }
  const toggle = (track: TrackId) => setOpen(open === track ? null : track);
  const isSubagentsOpen = open === 'subagents' && hasSubagents;
  const isWorkOpen = open === 'background' && hasWork;
  const tally = tallyOf(subagents);
  return (
    <div className={styles.tracks}>
      {isSubagentsOpen ? (
        <SubagentPanel subagents={subagents} onDismiss={props.onDismissSubagents} />
      ) : null}
      {isWorkOpen ? (
        <div className={styles.panel}>
          <BackgroundWorkList items={backgroundWork} onStop={props.onStopWork} />
        </div>
      ) : null}
      <div className={styles.pills}>
        {hasSubagents ? (
          <TrackPill isOpen={isSubagentsOpen} onToggle={() => toggle('subagents')}>
            <Icon name={SUBAGENT_ICON} size={ICON_SIZE} />
            <span>{formatMessage(text.subagentPill, { n: tally.total })}</span>
            <span className={styles.pillState}>{subagentStateText(tally, text)}</span>
          </TrackPill>
        ) : null}
        {hasWork ? (
          <TrackPill isOpen={isWorkOpen} onToggle={() => toggle('background')}>
            <span className={styles.pulse} aria-hidden />
            <span>{formatMessage(text.backgroundRunning, { n: backgroundWork.length })}</span>
          </TrackPill>
        ) : null}
      </div>
    </div>
  );
}
