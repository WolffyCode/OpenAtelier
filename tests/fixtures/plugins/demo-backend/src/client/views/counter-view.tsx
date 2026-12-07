import type { ModelHandleOf } from '@openatelier/sdk';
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
  if (!state.isOnline) {
    return text.connecting;
  }
  switch (state.link) {
    case 'not-installed':
      return text.notInstalled.replace('{plugin}', plugin);
    case 'not-running':
      return text.notRunning.replace('{plugin}', plugin);
    case 'contract-mismatch':
      return text.mismatch
        .replace('{page}', String(state.pageContract))
        .replace('{host}', String(state.hostContract));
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
  const canIncrement = state.isOnline && (state.link === 'linked' || state.link === 'unknown');
  return (
    <div className={styles.counter}>
      <output role={STATUS_ROLE} aria-label={text.title} className={styles.count}>
        {state.count ?? EMPTY_COUNT}
      </output>
      {unavailable !== null && <p role={ALERT_ROLE}>{unavailable}</p>}
      <Button
        disabled={isReadOnly || !canIncrement}
        onClick={() => void model.dispatch('increment', {})}
      >
        {text.increment}
      </Button>
    </div>
  );
}
