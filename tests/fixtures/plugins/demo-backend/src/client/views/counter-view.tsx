import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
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

/** 视图只展示模型状态；加一经过同一条模型命令。 */
export function CounterView({
  model,
  isReadOnly,
}: ViewProps<ModelHandleOf<typeof counterModel>>): ReactNode {
  const state = useModelState(model);
  const text = useText(messages);
  const displayText = useDisplayText();
  const plugin = displayText(manifest.name);
  const unavailable = unavailableText(state, text, plugin);
  return (
    <div className={styles.counter}>
      <output role={STATUS_ROLE} aria-label={text.title} className={styles.count}>
        {state.count ?? EMPTY_COUNT}
      </output>
      {unavailable !== null && <p role={ALERT_ROLE}>{unavailable}</p>}
      <Button
        disabled={isReadOnly || !state.canIncrement}
        onClick={() => void model.dispatch('increment', {})}
      >
        {text.increment}
      </Button>
    </div>
  );
}
