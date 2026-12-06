import {
  defineComposerControl,
  type ComposerControlDefinition,
  type ProviderChoice,
  type ProviderInfo,
} from '@openatelier/sdk';
import {
  composerControlView,
  Icon,
  joinClassNames,
  useText,
  type ComposerControlViewProps,
} from '@openatelier/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { withModel } from '../models/chat-choice.ts';
import { ChatPopover } from '../views/chat-popover.tsx';
import styles from '../views/chat.module.css';
import { ROLES } from '../views/aria.ts';

const PLUGIN_ID = 'openatelier.agents';
const READY = 'ready';
const PLAIN_BUTTON = 'button';
const CHEVRON = 'chevron-down';
const AGENT_ICON = 'sparkles';
const STRENGTH_ICON = 'brain';
const MODE_ICON = 'shield';
const DANGER_MODE_ICON = 'shield-alert';
const ICON_SIZE = 12;
const NAME_SEPARATOR = ' · ';
// 模式的 id 里带这些字的是危险的那档（不审批就改文件、跑命令），字和按钮都标红
const DANGER_MODE_WORDS = ['bypass', 'full', 'yolo', 'danger'];
// 选择器在工具栏里排在最前面，第三方控件默认的 0 排在它们后面
const ORDER = { agent: -30, strength: -20, mode: -10 } as const;

type Props = ComposerControlViewProps;

function providerOf(props: Props): ProviderInfo | undefined {
  return props.providers?.find((provider) => provider.id === props.choice?.provider);
}

function isDangerMode(modeId: string): boolean {
  const lower = modeId.toLowerCase();
  return DANGER_MODE_WORDS.some((word) => lower.includes(word));
}

/** 能不能改：只读和连不上由卡禁掉整个输入区；这里管「对话里只能换 CLI」。 */
function canChange(props: Props, isSwitchable: boolean): boolean {
  return props.choice !== null && (props.session.isDraft || isSwitchable);
}

function Trigger(props: {
  readonly icon: string;
  readonly label: string;
  readonly title: string;
  readonly isOpen: boolean;
  readonly isDisabled: boolean;
  readonly isDanger?: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.chip, props.isDanger === true && styles.danger)}
      title={props.title}
      aria-label={props.title}
      aria-expanded={props.isOpen}
      disabled={props.isDisabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} size={ICON_SIZE} />
      <span className={styles.chipLabel}>{props.label}</span>
      <Icon name={CHEVRON} size={ICON_SIZE} />
    </button>
  );
}

function useOpen() {
  const [isOpen, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return { isOpen, close, toggle: () => setOpen((open) => !open) };
}

function ProviderColumn(props: {
  readonly control: Props;
  readonly text: ChatText;
  readonly onPick: (provider: ProviderInfo) => void;
}): ReactNode {
  const { control, text } = props;
  return (
    <div className={styles.column} role={ROLES.group} aria-label={text.columnCli}>
      <div className={styles.columnTitle}>{text.columnCli}</div>
      {(control.providers ?? []).map((provider) => {
        const isReady = provider.status === READY;
        return (
          <button
            key={provider.id}
            type={PLAIN_BUTTON}
            role={ROLES.menuItemRadio}
            aria-checked={provider.id === control.choice?.provider}
            className={joinClassNames(
              styles.menuItem,
              provider.id === control.choice?.provider && styles.on,
            )}
            disabled={!isReady}
            title={provider.error ?? undefined}
            onClick={() => props.onPick(provider)}
          >
            <span>{provider.label}</span>
            {isReady ? null : <span className={styles.muted}>{text.providerUnavailable}</span>}
          </button>
        );
      })}
    </div>
  );
}

function ModelColumn(props: {
  readonly provider: ProviderInfo | undefined;
  readonly choice: ProviderChoice | null;
  readonly text: ChatText;
  readonly isDisabled: boolean;
  readonly onPick: (modelId: string) => void;
}): ReactNode {
  const { provider, choice, text } = props;
  return (
    <div className={styles.column} role={ROLES.group} aria-label={text.columnModel}>
      <div className={styles.columnTitle}>{text.columnModel}</div>
      {(provider?.models ?? []).map((model) => (
        <button
          key={model.id}
          type={PLAIN_BUTTON}
          role={ROLES.menuItemRadio}
          aria-checked={model.id === choice?.model}
          className={joinClassNames(styles.menuItem, model.id === choice?.model && styles.on)}
          disabled={props.isDisabled}
          onClick={() => props.onPick(model.id)}
        >
          <span>{model.label}</span>
          {model.isDefault ? <span className={styles.muted}>{text.defaultTag}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** CLI · 模型：一个弹层三列，CLI → 供应商（只有每个 CLI 自带的「官方」）→ 模型；底下一句什么时候生效。 */
function AgentPicker(props: Props): ReactNode {
  const text = useText(chatMessages);
  const { isOpen, close, toggle } = useOpen();
  const provider = providerOf(props);
  const model = provider?.models.find((each) => each.id === props.choice?.model);
  const label = [provider?.label ?? props.choice?.provider, model?.label ?? props.choice?.model]
    .filter((part) => part !== null && part !== undefined)
    .join(NAME_SEPARATOR);
  // 只交出换成哪个 CLI：这个 CLI 上次用的模型、强度、模式由对话卡按这台 host 上的对话补上
  const pickProvider = (picked: ProviderInfo) => {
    if (picked.id !== props.choice?.provider) {
      props.actions.setChoice({ provider: picked.id });
    }
  };
  const pickModel = (modelId: string) => {
    if (provider !== undefined && props.choice !== null) {
      props.actions.setChoice(withModel(props.choice, provider, modelId));
    }
  };
  return (
    <span className={styles.anchor}>
      <Trigger
        icon={AGENT_ICON}
        label={props.providers === null ? text.providersLoading : label}
        title={text.agentPicker}
        isOpen={isOpen}
        isDisabled={props.providers === null}
        onClick={toggle}
      />
      <ChatPopover
        isOpen={isOpen}
        onClose={close}
        label={text.agentPicker}
        className={styles.picker}
      >
        <div className={styles.columns}>
          <ProviderColumn control={props} text={text} onPick={pickProvider} />
          <div className={styles.column} role={ROLES.group} aria-label={text.columnSupplier}>
            <div className={styles.columnTitle}>{text.columnSupplier}</div>
            <div className={joinClassNames(styles.menuItem, styles.on)}>
              {text.officialSupplier}
            </div>
          </div>
          <ModelColumn
            provider={provider}
            choice={props.choice}
            text={text}
            isDisabled={!props.session.isDraft}
            onPick={pickModel}
          />
        </div>
        <div className={styles.pickerHint}>
          {props.session.isDraft ? text.pickerHintDraft : text.pickerHintLive}
        </div>
      </ChatPopover>
    </span>
  );
}

function OptionMenu(props: {
  readonly icon: string;
  readonly title: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly selectedId: string | null | undefined;
  readonly isDisabled: boolean;
  readonly disabledReason: string | undefined;
  readonly isDanger?: (id: string) => boolean;
  readonly onPick: (id: string) => void;
}): ReactNode {
  const { isOpen, close, toggle } = useOpen();
  if (props.options.length === 0) {
    return null;
  }
  const selected = props.options.find((option) => option.id === props.selectedId);
  const isSelectedDanger = selected !== undefined && props.isDanger?.(selected.id) === true;
  return (
    <span className={styles.anchor}>
      <Trigger
        icon={isSelectedDanger ? DANGER_MODE_ICON : props.icon}
        label={selected?.label ?? props.title}
        title={props.disabledReason ?? props.title}
        isOpen={isOpen}
        isDisabled={props.isDisabled}
        isDanger={isSelectedDanger}
        onClick={toggle}
      />
      <ChatPopover isOpen={isOpen} onClose={close} label={props.title} className={styles.menu}>
        {props.options.map((option) => (
          <button
            key={option.id}
            type={PLAIN_BUTTON}
            role={ROLES.menuItemRadio}
            aria-checked={option.id === props.selectedId}
            className={joinClassNames(
              styles.menuItem,
              option.id === props.selectedId && styles.on,
              props.isDanger?.(option.id) === true && styles.danger,
            )}
            onClick={() => {
              props.onPick(option.id);
              close();
            }}
          >
            {option.label}
          </button>
        ))}
      </ChatPopover>
    </span>
  );
}

/** 强度：这个模型能用的那几档；对话里这一版只显示。 */
function StrengthPicker(props: Props): ReactNode {
  const text = useText(chatMessages);
  const model = providerOf(props)?.models.find((each) => each.id === props.choice?.model);
  const choice = props.choice;
  return (
    <OptionMenu
      icon={STRENGTH_ICON}
      title={text.strength}
      options={model?.thinkingOptions ?? []}
      selectedId={choice?.thinkingOptionId ?? model?.defaultThinkingOptionId}
      isDisabled={!canChange(props, false)}
      disabledReason={props.session.isDraft ? undefined : text.liveLocked}
      onPick={(thinkingOptionId) => {
        if (choice !== null) {
          props.actions.setChoice({ ...choice, thinkingOptionId });
        }
      }}
    />
  );
}

/** 模式：每个 CLI 自己的；危险的那档字是红的，选上后按钮也是红的。对话里这一版只显示。 */
function ModePicker(props: Props): ReactNode {
  const text = useText(chatMessages);
  const choice = props.choice;
  return (
    <OptionMenu
      icon={MODE_ICON}
      title={text.mode}
      options={providerOf(props)?.modes ?? []}
      selectedId={choice?.modeId ?? providerOf(props)?.defaultModeId}
      isDisabled={!canChange(props, false)}
      disabledReason={props.session.isDraft ? undefined : text.liveLocked}
      isDanger={isDangerMode}
      onPick={(modeId) => {
        if (choice !== null) {
          props.actions.setChoice({ ...choice, modeId });
        }
      }}
    />
  );
}

/**
 * 自带的选择器：跟第三方控件走同一个插槽接口（`toolbar`），排在最前面。第三方可以登记同一个插槽里的控件，
 * 也可以由主人在配置里换掉它们（以后）。
 */
export const choiceControls: readonly ComposerControlDefinition[] = [
  defineComposerControl({
    id: `${PLUGIN_ID}/agent-picker`,
    slot: 'toolbar',
    order: ORDER.agent,
    view: { web: composerControlView(AgentPicker) },
  }),
  defineComposerControl({
    id: `${PLUGIN_ID}/strength-picker`,
    slot: 'toolbar',
    order: ORDER.strength,
    view: { web: composerControlView(StrengthPicker) },
  }),
  defineComposerControl({
    id: `${PLUGIN_ID}/mode-picker`,
    slot: 'toolbar',
    order: ORDER.mode,
    view: { web: composerControlView(ModePicker) },
  }),
];
