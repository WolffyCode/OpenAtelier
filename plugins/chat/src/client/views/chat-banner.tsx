import { formatMessage } from '@openatelier/sdk';
import { Button, joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import type { ChatBanner } from '../models/chat-banner.ts';
import styles from './chat.module.css';
import { ROLES } from './aria.ts';

const SECOND_MS = 1000;

type Tone = 'bad' | 'warn';

function useSecondsUntil(at: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? null : Math.max(0, Math.ceil((at - now) / SECOND_MS));
}

function messageOf(banner: NonNullable<ChatBanner>, seconds: number | null, text: ChatText) {
  const messages: Record<NonNullable<ChatBanner>['kind'], string> = {
    connecting: text.bannerConnecting,
    offline:
      seconds === null ? text.bannerOffline : formatMessage(text.bannerOfflineRetry, { seconds }),
    rejected: text.bannerRejected,
    starting: text.bannerStarting,
    unavailable: text.bannerUnavailable,
    missing: text.bannerMissing,
  };
  return messages[banner.kind];
}

const TONES: Record<NonNullable<ChatBanner>['kind'], Tone> = {
  connecting: 'warn',
  offline: 'bad',
  rejected: 'bad',
  starting: 'warn',
  unavailable: 'bad',
  missing: 'bad',
};

/** agent对话框顶上那一条：连不上时带倒计时和「立即重试」。 */
export function ChatBannerView(props: {
  readonly banner: ChatBanner;
  readonly onRetry: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { banner } = props;
  const seconds = useSecondsUntil(banner?.kind === 'offline' ? banner.retryAt : null);
  if (banner === null) {
    return null;
  }
  const tone = TONES[banner.kind];
  return (
    <div className={joinClassNames(styles.banner, styles[tone])} role={ROLES.status}>
      <span>{messageOf(banner, seconds, text)}</span>
      {banner.kind === 'offline' ? <Button onClick={props.onRetry}>{text.retryNow}</Button> : null}
    </div>
  );
}
