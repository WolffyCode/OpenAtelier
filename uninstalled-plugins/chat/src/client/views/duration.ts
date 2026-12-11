import { formatMessage } from '@openatelier/sdk';
import { useEffect, useState } from 'react';
import type { ChatText } from '../../../i18n/chat-messages.ts';
import { durationPartsOf } from '../models/chat-activity.ts';

const SECOND_MS = 1000;

/** 每秒走一次的「现在」（毫秒时间戳）：计时用，不用计时的时候停着。 */
export function useNow(isTicking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isTicking) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, [isTicking]);
  return now;
}

/** 一段时间写成「38 秒」「1 分 5 秒」「1 小时 2 分」。 */
export function durationText(milliseconds: number, text: ChatText): string {
  const parts = durationPartsOf(milliseconds);
  if (parts.unit === 'seconds') {
    return formatMessage(text.durationSeconds, { seconds: parts.seconds });
  }
  if (parts.unit === 'minutes') {
    const { minutes, seconds } = parts;
    return formatMessage(text.durationMinutes, { minutes, seconds });
  }
  return formatMessage(text.durationHours, { hours: parts.hours, minutes: parts.minutes });
}

/** 一轮工作了多久：不到 1 秒写「工作了不到 1 秒」，不写「0 秒」。 */
export function turnTookText(milliseconds: number, text: ChatText): string {
  if (milliseconds < SECOND_MS) {
    return text.turnTookUnderSecond;
  }
  return formatMessage(text.turnTook, { duration: durationText(milliseconds, text) });
}
