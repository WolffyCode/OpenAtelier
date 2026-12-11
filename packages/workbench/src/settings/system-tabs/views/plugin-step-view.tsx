import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { SettingsNotice, useModelState, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { stepCardOf, type StepCardView, type StepName } from '../models/plugin-steps.ts';
import type { PluginStepState, pluginStepModel } from '../models/plugins.ts';
import { ConfirmCardView, confirmLabelOf } from './plugin-confirm.tsx';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type StepHandle = ModelHandleOf<typeof pluginStepModel>;
type Text = ReturnType<typeof usePluginText>;

const PLAIN_BUTTON = 'button';
const DANGER = 'danger';
const ROLE_PROGRESS = 'progressbar';
const PATH_INPUT_ID = 'openatelier-plugin-import-path';
const PERCENT = 100;
const SUGGESTIONS_ID = 'openatelier-plugin-import-suggestions';

function stepLabel(text: Text, view: StepCardView, step: StepName): string {
  const isSwap = step === 'swap' && view.flow !== 'market';
  const key = isSwap
    ? `step:swap-${view.flow === 'import' ? 'import' : 'rollback'}`
    : `step:${step}`;
  return text.pick(key, step);
}

function stepState(view: StepCardView, index: number): 'done' | 'current' | 'failed' | 'todo' {
  const isStopped = view.phase.step === 'failed' || view.phase.step === 'canceled';
  if (index === view.currentIndex) {
    return isStopped ? 'failed' : 'current';
  }
  const isDone = index < view.currentIndex || view.phase.step === 'done';
  return isDone ? 'done' : 'todo';
}

function Steps(props: { readonly view: StepCardView }): ReactNode {
  const { view } = props;
  const text = usePluginText();
  return (
    <ol className={styles.steps} aria-label={text.pick(`flow:${view.flow}`, view.flow)}>
      {view.steps.map((step, index) => {
        const state = stepState(view, index);
        return (
          <li
            key={step}
            className={styles.step}
            data-state={state}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {state === 'done' ? '✓' : String(index + 1)} {stepLabel(text, view, step)}
          </li>
        );
      })}
    </ol>
  );
}

function PickStep(props: {
  readonly state: PluginStepState;
  readonly model: StepHandle;
}): ReactNode {
  const { state, model } = props;
  const text = usePluginText();
  return (
    <section className={styles.block}>
      <label className={styles.blockTitle} htmlFor={PATH_INPUT_ID}>
        {text.texts.pathLabel}
      </label>
      <input
        id={PATH_INPUT_ID}
        className={styles.path}
        list={SUGGESTIONS_ID}
        placeholder={text.texts.pathPlaceholder}
        value={state.path}
        onChange={(event) => void model.dispatch('setPath', { path: event.target.value })}
      />
      <datalist id={SUGGESTIONS_ID}>
        {state.suggestions.map((path) => (
          <option key={path} value={path} />
        ))}
      </datalist>
      <span className={styles.muted}>{text.texts.importHintOne}</span>
      <span className={styles.muted}>{text.texts.importHintTwo}</span>
      <span className={styles.muted}>{text.texts.importHintThree}</span>
    </section>
  );
}

function ProgressStep(props: {
  readonly progress: number | undefined;
  readonly label: string;
}): ReactNode {
  const percent = Math.round((props.progress ?? 0) * PERCENT);
  return (
    <section className={styles.block}>
      <span>{props.label}</span>
      {props.progress === undefined ? null : (
        <div
          className={styles.progress}
          role={ROLE_PROGRESS}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={PERCENT}
        >
          <div className={styles.progressBar} style={{ width: `${percent}%` }} />
        </div>
      )}
    </section>
  );
}

// 还在走的几步：选包、下载、核对、确认、换上
function RunningBody(props: {
  readonly view: StepCardView;
  readonly state: PluginStepState;
  readonly model: StepHandle;
}): ReactNode {
  const { view, state, model } = props;
  const text = usePluginText();
  const { phase } = view;
  if (phase.step === 'pick') {
    return <PickStep state={state} model={model} />;
  }
  if (phase.step === 'download') {
    const percent = Math.round((phase.progress ?? 0) * PERCENT);
    const label = formatMessage(text.texts.downloadingPercent, { percent });
    return <ProgressStep progress={phase.progress} label={label} />;
  }
  if (phase.step === 'confirm') {
    return (
      <ConfirmCardView
        card={phase.card}
        unchecked={state.unchecked}
        onCheck={(id, isChecked) => void model.dispatch('setChecked', { id, isChecked })}
      />
    );
  }
  const label = phase.step === 'swap' ? text.texts.swappingNow : text.texts.verifyingNow;
  return <ProgressStep progress={undefined} label={label} />;
}

// 这一步的内容：走完的写生效，没做成的写哪一关、为什么，取消的写什么都没变
function PhaseBody(props: {
  readonly view: StepCardView;
  readonly state: PluginStepState;
  readonly model: StepHandle;
}): ReactNode {
  const { phase } = props.view;
  const text = usePluginText();
  if (phase.step === 'done') {
    return <SettingsNotice text={text.texts.doneTitle} />;
  }
  if (phase.step === 'failed') {
    const reason = formatMessage(text.texts.failedTitle, {
      reason: text.diagnostic(phase.problem),
    });
    return <SettingsNotice tone={DANGER} text={[reason, text.texts.nothingChanged].join(' ')} />;
  }
  if (phase.step === 'canceled') {
    return <SettingsNotice text={text.texts.canceledTitle} />;
  }
  return <RunningBody {...props} />;
}

// 底下一排：左边「取消」，右边这一步的主操作（还点不了的灰着）
function Footer(props: {
  readonly view: StepCardView;
  readonly state: PluginStepState;
  readonly model: StepHandle;
}): ReactNode {
  const { view, state, model } = props;
  const text = usePluginText();
  const { phase } = view;
  const card = phase.step === 'confirm' ? phase.card : undefined;
  const checkedCount =
    card === undefined
      ? 0
      : card.items.filter((item) => !state.unchecked.includes(item.plugin.id)).length;
  return (
    <div className={styles.actions}>
      {view.canCancel || phase.step === 'pick' ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => void model.dispatch('cancel', {})}
        >
          {text.texts.cancel}
        </button>
      ) : null}
      {phase.step === 'pick' ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          disabled={state.path.trim().length === 0}
          onClick={() => void model.dispatch('importLocal', {})}
        >
          {text.texts.importButton}
        </button>
      ) : null}
      {card === undefined ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          disabled={card.problems.length > 0}
          onClick={() => void model.dispatch('confirm', {})}
        >
          {confirmLabelOf(text, card, checkedCount)}
        </button>
      )}
    </div>
  );
}

/** 装、更新、导入、退回的步骤卡：一排步骤、这一步的内容、底下一排按钮（设置定稿第 4.4.7 节，照现在的框架开在右边）。 */
export function PluginStepView(props: ViewProps<StepHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const view = stepCardOf(state.tracking, state.market);
  return (
    <div className={styles.body} data-step={view.phase.step}>
      <h2 className={styles.headName}>{text.pick(`flow:${view.flow}`, view.flow)}</h2>
      <Steps view={view} />
      {state.failure === null ? null : (
        <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
      )}
      <PhaseBody view={view} state={state} model={model} />
      <Footer view={view} state={state} model={model} />
    </div>
  );
}
