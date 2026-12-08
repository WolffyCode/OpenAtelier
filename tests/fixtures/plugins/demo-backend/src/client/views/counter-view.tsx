import { formatMessage, type ClipboardErrorCode, type ModelHandleOf } from '@openatelier/sdk';
import { Button, useDisplayText, useModelState, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import manifest from '../../../plugin.json' with { type: 'json' };
import { messages } from '../../../i18n/messages.ts';
import type { counterModel, CounterState } from '../models/counter.ts';
import styles from './counter.module.css';

const STATUS_ROLE = 'status';
const ALERT_ROLE = 'alert';
const EMPTY_COUNT = '—';

function unavailableText(
  state: CounterState,
  text: ReturnType<typeof messages.pick>,
  plugin: string,
): string | null {
  if (state.connectionState !== 'online') {
    return text[state.connectionState];
  }
  switch (state.link) {
    case 'not-installed':
      return formatMessage(text.notInstalled, { plugin });
    case 'not-running':
      return formatMessage(text.notRunning, { plugin });
    case 'contract-mismatch':
      return formatMessage(text.mismatch, {
        page: state.pageContract,
        host: String(state.hostContract),
      });
    case 'linked':
    case 'unknown':
      break;
  }
  return state.hasFailure ? text.failed : null;
}

function copyFailureText(
  state: CounterState,
  text: ReturnType<typeof messages.pick>,
): string | null {
  if (state.copyFailure === null) {
    return null;
  }
  const failureMessages: Record<ClipboardErrorCode, string> = {
    UNAVAILABLE: text.copyUnavailable,
    PERMISSION_DENIED: text.copyDenied,
    INTERNAL: text.copyFailed,
  };
  return failureMessages[state.copyFailure];
}

/** 视图只展示模型状态；用户操作都经过模型命令。 */
export function CounterView({
  model,
  isReadOnly,
}: ViewProps<ModelHandleOf<typeof counterModel>>): ReactNode {
  const state = useModelState(model);
  const text = useText(messages);
  const displayText = useDisplayText();
  const plugin = displayText(manifest.name);
  const unavailable = unavailableText(state, text, plugin);
  const copyFailure = copyFailureText(state, text);
  return (
    <div className={styles.counter}>
      <output role={STATUS_ROLE} aria-label={text.title} className={styles.count}>
        {state.count ?? EMPTY_COUNT}
      </output>
      {unavailable !== null && <p role={ALERT_ROLE}>{unavailable}</p>}
      {copyFailure !== null && <p role={ALERT_ROLE}>{copyFailure}</p>}
      <Button
        disabled={isReadOnly || !state.canIncrement}
        onClick={() => void model.dispatch('increment', {})}
      >
        {text.increment}
      </Button>
      <Button disabled={state.count === null} onClick={() => void model.dispatch('copyCount', {})}>
        {text.copyCount}
      </Button>
    </div>
  );
}
