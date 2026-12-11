import {
  Icon,
  joinClassNames,
  useShortcut,
  useText,
  type ComposerControlViewProps,
} from '@openatelier/ui';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { cliReadinessOf } from '../models/chat-choice.ts';
import {
  chosenModelOf,
  MODEL_COLUMNS,
  modelRowsOf,
  type ChosenModel,
  type ChosenSupplier,
  type ModelBrowse,
  type ModelColumn,
  type ModelRow,
} from '../models/model-path.ts';
import type { OpenModelPicker } from '../models/model-picker-state.ts';
import { ROLES } from '../views/aria.ts';
import { ChatPopover } from '../views/chat-popover.tsx';
import { CliIcon } from '../views/cli-icon.tsx';
import { PickerColumns, type PickerColumn } from '../views/picker-columns.tsx';
import pickerStyles from '../views/picker.module.css';
import styles from './controls.module.css';
import { StrengthBars } from './strength-bars.tsx';
import { useModelPicker } from './use-model-picker.ts';

const PLAIN_BUTTON = 'button';
// agent对话框声明的「选模型」快捷键的 id（components.ts）
const PICK_MODEL_SHORTCUT = 'pickModel';
const MODEL_COLUMN = 'model';
const CHECK_ICON = 'check';
const BACK_ICON = 'chevron-left';
const NOTE_ICON = 'zap';
const ICON_SIZE = 14;
const SMALL_ICON = 13;
const PATH_SEPARATOR = ' / ';
/** 模型多过这么多个才出搜索框。 */
const SEARCH_FROM = 8;
/**
 * 四栏并排时弹层多宽：picker.module.css 里 `.modelColumns` 的四栏、栏间距、边距和边框加起来。
 * 弹层左边跟输入框对齐，输入框比它窄时一次只显示一栏，免得伸出输入框右边。
 */
const FOUR_COLUMNS_WIDTH = 610;
const INPUT_BOX = '[data-chat-input]';
const CARET_KEYS = ['ArrowLeft', 'ArrowRight'];

type Props = ComposerControlViewProps;

function columnTitles(text: ChatText): Readonly<Record<ModelColumn, string>> {
  return {
    cli: text.columnCli,
    supplier: text.columnSupplier,
    model: text.columnModel,
    strength: text.strength,
  };
}

function RowTail(props: {
  readonly row: ModelRow;
  readonly column: ModelColumn;
  readonly level: number;
  readonly count: number;
}): ReactNode {
  const text = useText(chatMessages);
  const { row } = props;
  return (
    <>
      {row.isDisabled ? <span className={pickerStyles.tag}>{text.providerUnavailable}</span> : null}
      {row.isDefault ? <span className={pickerStyles.tag}>{text.defaultTag}</span> : null}
      {row.isInUse ? (
        <span className={pickerStyles.inUse}>
          <Icon name={CHECK_ICON} size={SMALL_ICON} />
        </span>
      ) : null}
      {props.column === 'strength' ? (
        <StrengthBars level={props.level} count={props.count} />
      ) : null}
    </>
  );
}

/** 模型提供方那一栏的第二行：出了状况写原因，自配的写说明，官方写「用它自己的登录」。别的栏没有第二行。 */
function detailOf(column: ModelColumn, row: ModelRow, officialDetail: string): string | undefined {
  if (column !== 'supplier') {
    return undefined;
  }
  const isOfficial = row.label === '';
  return row.problem ?? row.detail ?? (isOfficial ? officialDetail : undefined);
}

function pickerColumnOf(
  column: ModelColumn,
  browse: ModelBrowse,
  labels: { readonly title: string; readonly official: string; readonly officialDetail: string },
): PickerColumn {
  const rows = modelRowsOf(column, browse);
  return {
    id: column,
    title: labels.title,
    items: rows.map((row, index) => ({
      id: row.id,
      label: row.label === '' ? labels.official : row.label,
      isSelected: row.isSelected,
      isDisabled: row.isDisabled,
      title: row.problem ?? undefined,
      detail: detailOf(column, row, labels.officialDetail),
      isWarning: row.isWarning,
      lead: column === 'cli' ? <CliIcon cli={row.id} size={ICON_SIZE} /> : null,
      tail: <RowTail row={row} column={column} level={index} count={rows.length} />,
    })),
  };
}

/** 四栏的内容；没有强度可选的模型，强度栏是空的。模型多了在那一栏顶上放搜索框。弹层没开时是空的。 */
function pickerColumnsOf(
  browse: ModelBrowse | null,
  text: ChatText,
  onSearch: (query: string) => void,
): readonly PickerColumn[] {
  if (browse === null) {
    return [];
  }
  const titles = columnTitles(text);
  const hasSearch = modelRowsOf('model', { ...browse, query: '' }).length >= SEARCH_FROM;
  const search = { value: browse.query, placeholder: text.modelSearch, onChange: onSearch };
  return MODEL_COLUMNS.map((column) => ({
    ...pickerColumnOf(column, browse, {
      title: titles[column],
      official: text.officialSupplier,
      officialDetail: text.officialSupplierDetail,
    }),
    search: column === 'model' && hasSearch ? search : undefined,
  }));
}

function isRoomTight(button: Element): boolean {
  const inputWidth = button.closest(INPUT_BOX)?.clientWidth ?? 0;
  return inputWidth < FOUR_COLUMNS_WIDTH;
}

/** 这次选了什么时候生效：草稿里随便换，同一个 CLI 马上生效，换 CLI 跟着下一条消息。 */
function whenItApplies(props: Props, browse: ModelBrowse, text: ChatText): string {
  if (props.session.isDraft) {
    return text.pickerHintDraft;
  }
  const isSwitching = browse.path.provider !== props.session.cli || props.isSwitchStaged;
  return isSwitching ? text.pickerHintSwitch : text.pickerHintLive;
}

interface Segment {
  readonly column: ModelColumn;
  readonly className: string | undefined;
  readonly content: ReactNode;
}

/** 「模型提供方」那一段写什么、什么颜色：自己配的出了状况标橙，列表里找不到了标红。 */
function supplierLookOf(
  supplier: ChosenSupplier,
  text: ChatText,
): { readonly label: string; readonly tone: string | undefined } {
  if (supplier.kind === 'official') {
    return { label: text.officialSupplier, tone: undefined };
  }
  if (supplier.kind === 'missing') {
    return { label: text.supplierMissing, tone: styles.danger };
  }
  return { label: supplier.label, tone: supplier.isWarning ? styles.warning : undefined };
}

/** 按钮上「模型提供方」那一段；放不下时它先截短，见 controls.module.css 的 `.supplier`（需求 0155）。 */
function supplierSegmentOf(supplier: ChosenSupplier, text: ChatText): Segment {
  const { label, tone } = supplierLookOf(supplier, text);
  return {
    column: 'supplier',
    className: joinClassNames(styles.supplier, tone),
    content: <span className={styles.supplierName}>{label}</span>,
  };
}

/** 按钮上的四段：CLI、模型提供方、模型、强度；模型没有强度可选时只有三段。 */
function segmentsOf(chosen: ChosenModel, text: ChatText): readonly Segment[] {
  const { strengths, level } = chosen;
  const cli = (
    <>
      <CliIcon cli={chosen.cli} size={ICON_SIZE} />
      <span className={styles.cliName}>{chosen.cliName}</span>
    </>
  );
  const strength = (
    <>
      <StrengthBars level={level} count={strengths.length} />
      <span className={styles.strengthName}>{strengths[level]?.label}</span>
    </>
  );
  const segments: Segment[] = [
    { column: 'cli', className: undefined, content: cli },
    supplierSegmentOf(chosen.supplier, text),
    {
      column: 'model',
      className: joinClassNames(styles.model, chosen.isModelLoading && styles.modelLoading),
      content: (
        <span className={styles.modelName}>
          {chosen.isModelLoading ? text.providersLoading : chosen.modelName}
        </span>
      ),
    },
    { column: 'strength', className: styles.strength, content: strength },
  ];
  return strengths.length > 0 ? segments : segments.slice(0, -1);
}

/** 弹层里的内容：一次一栏时顶上能返回，中间是几栏，底下写什么时候生效。 */
function PickerBody(props: {
  readonly open: OpenModelPicker;
  readonly columns: readonly PickerColumn[];
  readonly note: string;
  readonly onPick: (column: ModelColumn, id: string) => void;
  readonly onBack: () => void;
}): ReactNode {
  const { open, columns } = props;
  const isFirst = open.column === MODEL_COLUMNS[0];
  const trail = columns
    .slice(0, MODEL_COLUMNS.indexOf(open.column))
    .map((column) => column.items.find((item) => item.isSelected)?.label);
  return (
    <>
      {open.isSingle && !isFirst ? (
        <button type={PLAIN_BUTTON} className={pickerStyles.back} onClick={props.onBack}>
          <Icon name={BACK_ICON} size={SMALL_ICON} />
          {trail.join(PATH_SEPARATOR)}
        </button>
      ) : null}
      <PickerColumns
        columns={columns}
        activeId={open.column}
        isSingle={open.isSingle}
        className={pickerStyles.modelColumns}
        onPick={(columnId, itemId) => {
          const column = MODEL_COLUMNS.find((each) => each === columnId);
          if (column !== undefined) {
            props.onPick(column, itemId);
          }
        }}
      />
      <div className={pickerStyles.footer}>
        <Icon name={NOTE_ICON} size={SMALL_ICON} />
        <span>{props.note}</span>
      </div>
    </>
  );
}

/** 还没有选择时：CLI 还在加载，或者一个能用的都没有（悬停写每个为什么用不了）。 */
function NoChoice(props: { readonly providers: Props['providers'] }): ReactNode {
  const text = useText(chatMessages);
  if (cliReadinessOf(null, props.providers) === 'loading') {
    return <span className={styles.loading}>{text.providersLoading}</span>;
  }
  const problems = props.providers?.flatMap((each) => each.error ?? []) ?? [];
  return (
    <span className={styles.loading} title={problems.join('\n')}>
      {text.noCliAvailable}
    </span>
  );
}

/** 搜索框里有字时 ←→ 归光标，输入法在拼字时都归它。 */
function isForSearchBox(event: KeyboardEvent): boolean {
  const isTyping = event.target instanceof HTMLInputElement && event.target.value !== '';
  return event.nativeEvent.isComposing || (isTyping && CARET_KEYS.includes(event.key));
}

/**
 * 选模型和强度：一个按钮四段，弹层四栏，点哪一段就停在哪一栏。选中的几项用细线连着。点 CLI、模型提供方只是翻看，
 * 点模型、强度才算选定；选完不关，点外面或按 Esc 才关。
 */
export function ModelPicker(props: Props): ReactNode {
  const text = useText(chatMessages);
  const picker = useModelPicker(props);
  const { open, browse } = picker;
  const segmentsRef = useRef<HTMLDivElement>(null);
  useShortcut(PICK_MODEL_SHORTCUT, () => {
    if (segmentsRef.current !== null && open === null) {
      picker.toggle(MODEL_COLUMN, isRoomTight(segmentsRef.current));
    }
  });
  const columns = pickerColumnsOf(browse, text, picker.search);
  if (props.providers === null || props.choice === null) {
    return <NoChoice providers={props.providers} />;
  }
  const titles = columnTitles(text);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isForSearchBox(event) && picker.press(event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  return (
    <div
      ref={segmentsRef}
      role={ROLES.group}
      aria-label={text.agentPicker}
      className={joinClassNames(styles.segments, props.isSwitchStaged && styles.staged)}
    >
      {segmentsOf(chosenModelOf(props.choice, props.providers), text).map((segment) => (
        <button
          key={segment.column}
          type={PLAIN_BUTTON}
          className={joinClassNames(styles.segment, segment.className)}
          title={titles[segment.column]}
          aria-expanded={open?.column === segment.column}
          onClick={(event) => picker.toggle(segment.column, isRoomTight(event.currentTarget))}
        >
          {segment.content}
        </button>
      ))}
      <ChatPopover
        isOpen={open !== null}
        onClose={picker.close}
        label={text.agentPicker}
        alignToClosest={INPUT_BOX}
        onKeyDown={onKeyDown}
      >
        {open === null || browse === null ? null : (
          <PickerBody
            open={open}
            columns={columns}
            note={whenItApplies(props, browse, text)}
            onPick={picker.pick}
            onBack={picker.back}
          />
        )}
      </ChatPopover>
    </div>
  );
}
