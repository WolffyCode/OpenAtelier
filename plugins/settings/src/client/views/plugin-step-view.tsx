import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  joinClassNames,
  SettingsNotice,
  subtleScrollbar,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { stepViewOf, type StepPrimary, type StepView } from '../models/plugin-steps.ts';
import type { PluginStepState, pluginStepModelOf } from '../models/plugins.ts';
import { ConfirmCardView, confirmLabelOf } from './plugin-confirm.tsx';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type StepHandle = ModelHandleOf<ReturnType<typeof pluginStepModelOf>>;
type Text = ReturnType<typeof usePluginText>;

const PLAIN_BUTTON = 'button';
const DANGER = 'danger';
const ROLE_PROGRESS = 'progressbar';
const PATH_INPUT_ID = 'openatelier-plugin-import-path';
const PERCENT = 100;
const SUGGESTIONS_ID = 'openatelier-plugin-import-suggestions';

const STEP_MARKS: Readonly<Record<StepView['steps'][number]['state'], string | null>> = {
  done: '✓',
  failed: '✕',
  current: null,
  todo: null,
};

/**
 * 一排圆圈连成的步骤（设置稿第 4.4.7 节，需求 0271）：做完的绿勾、正在的蓝底一圈光、没轮到的灰圈写数字、没过的红叉；做完的
 * 那几段连线变绿。
 */
function Steps(props: { readonly view: StepView }): ReactNode {
  const { view } = props;
  const text = usePluginText();
  return (
    <ol className={styles.steps} aria-label={text.pick(`flow:${view.flow}`, view.flow)}>
      {view.steps.map((step, index) => (
        <li
          key={step.name}
          className={styles.step}
          data-state={step.state}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <span className={styles.stepMark} aria-hidden>
            {STEP_MARKS[step.state] ?? String(index + 1)}
          </span>
          <span className={styles.stepName}>{text.pick(`step:${step.labelKey}`, step.name)}</span>
        </li>
      ))}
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
  readonly view: StepView;
  readonly state: PluginStepState;
  readonly model: StepHandle;
}): ReactNode {
  const { view, state, model } = props;
  const text = usePluginText();
  const { phase, confirm } = view;
  if (phase.step === 'pick') {
    return <PickStep state={state} model={model} />;
  }
  if (phase.step === 'download') {
    const percent = Math.round((phase.progress ?? 0) * PERCENT);
    const label = formatMessage(text.texts.downloadingPercent, { percent });
    return <ProgressStep progress={phase.progress} label={label} />;
  }
  if (confirm !== null) {
    return (
      <ConfirmCardView
        confirm={confirm}
        onCheck={(id, isChecked) => void model.dispatch('setChecked', { id, isChecked })}
      />
    );
  }
  const label = phase.step === 'swap' ? text.texts.swappingNow : text.texts.verifyingNow;
  return <ProgressStep progress={undefined} label={label} />;
}

// 这一步的内容：走完的写生效，没做成的写哪一关、为什么，取消的写已取消（「什么都没变」只在底下一排左边写）
function PhaseBody(props: {
  readonly view: StepView;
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
    return <SettingsNotice tone={DANGER} text={reason} />;
  }
  if (phase.step === 'canceled') {
    return <SettingsNotice text={text.texts.canceledTitle} />;
  }
  return <RunningBody {...props} />;
}

function primaryLabelOf(text: Text, primary: StepPrimary): string {
  if (primary.kind === 'confirm') {
    return confirmLabelOf(text, { label: primary.label, checkedCount: primary.count });
  }
  if (primary.kind === 'busy') {
    return text.pick(`busy:${primary.labelKey}`, primary.labelKey);
  }
  if (primary.kind === 'view-plugin') {
    return formatMessage(text.texts.viewPlugin, { name: text.display(primary.name) });
  }
  return text.texts[PRIMARY_KEYS[primary.kind]];
}

const PRIMARY_KEYS = {
  import: 'importButton',
  'pick-again': 'pickAgain',
  retry: 'stepRetry',
} as const;

// 主操作点了发哪条命令；灰着的（在做的）不发
function runPrimary(model: StepHandle, primary: StepPrimary): void {
  const commands = {
    import: () => void model.dispatch('importLocal', {}),
    confirm: () => void model.dispatch('confirm', {}),
    'view-plugin': () => {
      if ('pluginId' in primary) {
        void model.dispatch('openDetail', { id: primary.pluginId });
      }
    },
    'pick-again': () => void model.dispatch('pickAgain', {}),
    retry: () => void model.dispatch('retry', {}),
    busy: () => undefined,
  } as const;
  commands[primary.kind]();
}

// 底下一排：左边「什么都没变」，右边「取消」和这一步的主操作（还点不了的灰着写在做什么）
function Footer(props: { readonly view: StepView; readonly model: StepHandle }): ReactNode {
  const { view, model } = props;
  const text = usePluginText();
  const { primary, cancel } = view;
  return (
    <div className={styles.footer}>
      {view.isNothingChanged ? (
        <span className={styles.muted}>{text.texts.nothingChanged}</span>
      ) : null}
      <span className={styles.spacer} />
      {cancel === null ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          disabled={!cancel.isEnabled}
          onClick={() => void model.dispatch('cancel', {})}
        >
          {text.texts.cancel}
        </button>
      )}
      {primary === null ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          disabled={!primary.isEnabled}
          onClick={() => runPrimary(model, primary)}
        >
          {primaryLabelOf(text, primary)}
        </button>
      )}
    </div>
  );
}

/**
 * 装、更新、导入、退回、装回自带的、卸载的步骤卡（设置稿第 4.4.7 节）：在这一层里居中、最宽 660 的一张卡；上面标题和一排步骤，
 * 中间这一步的内容（长了只滚中间），底下一排按钮钉在卡的下边。
 */
export function PluginStepView(props: ViewProps<StepHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const view = stepViewOf(state);
  return (
    <div className={styles.stepStage}>
      <div className={styles.stepCard} data-step={view.phase.step}>
        <div className={styles.stepHead}>
          <h2 className={styles.headName}>{text.pick(`flow:${view.flow}`, view.flow)}</h2>
          <Steps view={view} />
        </div>
        <div className={joinClassNames(styles.stepBody, subtleScrollbar)}>
          {state.failure === null ? null : (
            <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
          )}
          <PhaseBody view={view} state={state} model={model} />
        </div>
        <Footer view={view} model={model} />
      </div>
    </div>
  );
}
