import type { HostId } from '@openatelier/protocol';
import {
  formatMessage,
  type EntryOf,
  type ExtensionItem,
  type ModelHandleOf,
} from '@openatelier/sdk';
import type { ServiceStatus } from '@openatelier/sdk';
import { Button, TextInput, useModelState, useText, type ViewProps } from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { BadgesPoint } from '../../shared/index.ts';
import type { demoCardModel } from '../models/demo-card.ts';
import type { DemoCardLinks } from './demo-card-links.ts';
import styles from './views.module.css';

type DemoCardHandle = ModelHandleOf<typeof demoCardModel>;
type Badge = EntryOf<BadgesPoint>;

interface Reply {
  readonly text: string;
  readonly by: string;
  readonly version: string;
}

const STATUS_ROLE = 'status';

/** 同一个口子里不同插件的条目 id 可以一样，key 要连归谁一起。 */
function badgeKeyOf(badge: ExtensionItem<Badge>): string {
  return `${badge.owner}/${badge.entry.id}`;
}

/**
 * 订一个外面的值（门面的状态、口子的条目）：React 挂上监听以后会再取一次，取初值和挂监听之间变了也不会漏
 * （0243 一审 S1）。外面每次取可能回新对象，内容没变就还回上一个，免得 React 当成一直在变。
 */
function useExternalValue<Value>(
  subscribe: (onChange: () => void) => () => void,
  read: () => Value,
): Value {
  const last = useRef<{ readonly value: Value; readonly json: string }>(undefined);
  const snapshot = useCallback(() => {
    const value = read();
    const json = JSON.stringify(value);
    if (last.current?.json !== json) {
      last.current = { value, json };
    }
    return last.current.value;
  }, [read]);
  return useSyncExternalStore(subscribe, snapshot);
}

/** 回声服务在这台主机上的状态，变了就跟着变。 */
function useEchoStatus(links: DemoCardLinks, hostId: HostId): ServiceStatus {
  const subscribe = useCallback(
    (onChange: () => void) =>
      links.echo.onStatus((changedHostId) => {
        if (changedHostId === hostId) {
          onChange();
        }
      }),
    [links, hostId],
  );
  const read = useCallback(() => links.echo.status(hostId), [links, hostId]);
  return useExternalValue(subscribe, read);
}

/** `ticks` 最新的数；还没开场时是 `undefined`。换代以后会收到 `epoch-changed` 的整份，照样取里面的数。 */
function useTicks(links: DemoCardLinks, hostId: HostId): number | undefined {
  const [ticks, setTicks] = useState<number>();
  useEffect(
    () =>
      links.echo.subscribe(
        'ticks',
        { hostId },
        {
          onOpening: (opening) => setTicks(opening.data.n),
          onEvent: (event) => setTicks(event.n),
        },
      ),
    [links, hostId],
  );
  return ticks;
}

/** 徽章口子里现在登记着的条目，有增有减就重画。 */
function useBadges(links: DemoCardLinks): readonly ExtensionItem<Badge>[] {
  const subscribe = useCallback(
    (onChange: () => void) => links.badges.subscribe(onChange),
    [links],
  );
  const read = useCallback(() => links.badges.items(), [links]);
  return useExternalValue(subscribe, read);
}

interface HostedProps {
  readonly links: DemoCardLinks;
  readonly model: DemoCardHandle;
  readonly hostId: HostId;
  readonly isReadOnly: boolean;
}

/** 知道对着哪台主机以后的演示卡：输入框和发送、服务状态、ticks、徽章，以及判断重没重建的两样。 */
function HostedDemoCard({ links, model, hostId, isReadOnly }: HostedProps): ReactNode {
  const state = useModelState(model);
  const text = useText(messages);
  const status = useEchoStatus(links, hostId);
  const ticks = useTicks(links, hostId);
  const badges = useBadges(links);
  const [reply, setReply] = useState<Reply>();
  const [failure, setFailure] = useState<string>();

  const send = async (): Promise<void> => {
    try {
      setReply(await links.echo.call('echo', { hostId, text: state.text }));
      setFailure(undefined);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.row}>
        <TextInput
          aria-label={text.input}
          value={state.text}
          disabled={isReadOnly}
          onChange={(event) => void model.dispatch('write', { text: event.target.value })}
        />
        <Button disabled={isReadOnly} onClick={() => void send()}>
          {text.send}
        </Button>
      </div>
      {reply !== undefined && (
        <output className={styles.value}>{formatMessage(text.reply, { ...reply })}</output>
      )}
      {failure !== undefined && (
        <output className={styles.value}>{formatMessage(text.failed, { message: failure })}</output>
      )}
      <output role={STATUS_ROLE}>{formatMessage(text.status, { state: status.state })}</output>
      {/* 门面 unavailable：这台主机没这项能力，不算插件起不来（设计第 5.3 节，验收 27） */}
      {status.state === 'unavailable' && <output>{text.unavailable}</output>}
      <output>
        {ticks === undefined ? text.noTicks : formatMessage(text.ticks, { n: ticks })}
      </output>
      <div className={styles.row} aria-label={text.badges}>
        {badges.map((badge) => (
          <span key={badgeKeyOf(badge)}>{badge.entry.label}</span>
        ))}
      </div>
      <div className={styles.row}>
        <span className={styles.hint}>
          {formatMessage(text.startedAt, { startedAt: state.startedAt })}
        </span>
        <span className={styles.hint}>{formatMessage(text.count, { count: state.count })}</span>
        <Button onClick={() => void model.dispatch('bump', {})}>{text.bump}</Button>
      </div>
    </div>
  );
}

/**
 * 演示卡的视图（设计第 13.2 节）。页签没带 `hostId` 时只显示「关掉重开」，跟第 7.2 节对旧页签的规矩一样，
 * 不从别处补主机。
 */
export function demoCardViewOf(
  links: DemoCardLinks,
): (props: ViewProps<DemoCardHandle>) => ReactNode {
  return function DemoCardView({ model, hostId, isReadOnly }) {
    const text = useText(messages);
    if (hostId === undefined) {
      return <p className={styles.hint}>{text.reopen}</p>;
    }
    // 换了主机整张卡从头来：回来的字、ticks 都是那台主机的
    return (
      <HostedDemoCard
        key={hostId}
        links={links}
        model={model}
        hostId={hostId}
        isReadOnly={isReadOnly}
      />
    );
  };
}
