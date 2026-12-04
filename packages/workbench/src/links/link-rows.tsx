import {
  boundCardIdOf,
  boundGroupsOf,
  colorSlotOf,
  factoryRuleOf,
  ownRuleOf,
  ruleOf,
  type CanvasState,
  type ContentTabState,
  type JumpRule,
} from '@openatelier/client-core';
import { formatMessage, type CardId, type OpensDeclaration } from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinkActions } from './link-actions.ts';
import { linkColor, rowColorStyle } from './link-colors.ts';
import { cardDisplay, kindDisplay } from './link-display.ts';
import { useLinks, type LinkRow } from './link-store.ts';
import styles from './links.module.css';

const PLAIN_BUTTON = 'button';
const SMALL_ICON = 12;
const ROW_ICON = 14;
const LOCATE_ICON = 'locate';
const CHEVRON_ICON = 'chevron-down';
const PICK_ICON = 'mouse-pointer-click';
const DANGER = 'danger';
const PICKING = 'picking';
const MENU_ROLE = 'menu';
const CHECKBOX_ROLE = 'menuitemcheckbox';
const CHECK_ICON = 'check';
const MENU_GAP = 4;

type Text = ReturnType<typeof messages.pick>;

/** 「同一张」多选菜单开在哪一行、挂在哪个按钮下面。 */
export interface SameCardMenuRequest extends LinkRow {
  readonly anchor: { readonly left: number; readonly bottom: number };
}

/** 一行要知道的：哪个页签、它的组件的 opens、画布状态、打开「同一张」多选的办法。 */
interface RowContext {
  readonly tab: ContentTabState;
  readonly opens: OpensDeclaration;
  readonly state: CanvasState;
  readonly onOpenSameCard: (request: SameCardMenuRequest) => void;
}

const TARGET_OPTIONS = [
  { target: 'new', icon: 'copy-plus', label: 'targetNew' },
  { target: 'bound', icon: 'anchor', label: 'targetBound' },
  { target: 'existing', icon: PICK_ICON, label: 'targetExisting' },
] as const;

/** 一张卡的小标签：当前页签的图标和标题，另外还有几个页签；点它在画布上找到这张卡。 */
export function CardChip(props: {
  readonly cardId: CardId;
  readonly state: CanvasState;
}): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useLinkActions();
  const card = props.state.cards.find((each) => each.id === props.cardId);
  if (card === undefined) {
    return null;
  }
  const shown = cardDisplay(runtime, card);
  const title = display(shown.title);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.chip}
      title={formatMessage(text.locateCard, { title })}
      onClick={() => actions.locateCard(card.id)}
    >
      <Icon name={shown.icon} size={SMALL_ICON} />
      <span className={styles.ellipsis}>{title}</span>
      {shown.otherTabCount > 0 ? (
        <span className={styles.more}>
          {formatMessage(text.moreTabs, { count: shown.otherTabCount })}
        </span>
      ) : null}
      <Icon name={LOCATE_ICON} size={SMALL_ICON} />
    </button>
  );
}

function changeTag(tab: ContentTabState, kind: string, text: Text): ReactNode {
  const own = ownRuleOf(tab, kind);
  if (own?.target === 'bound' && own.autoChanged === true) {
    return (
      <span className={styles.tag} data-tone={DANGER} title={text.autoChangedHint}>
        {text.autoChangedTag}
      </span>
    );
  }
  return own === undefined ? null : <span className={styles.tag}>{text.changedTag}</span>;
}

function useGroupLabel(context: RowContext, kind: string, group: string): string {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const mates = (boundGroupsOf(context.tab, context.opens).get(group) ?? []).filter(
    (each) => each !== kind,
  );
  if (mates.length === 0) {
    return text.soloCard;
  }
  const names = mates.map((mate) => display(kindDisplay(runtime, mate).title)).join('、');
  return formatMessage(text.withKinds, { kinds: names });
}

function BoundDetail(props: {
  readonly context: RowContext;
  readonly kind: string;
  readonly group: string;
}): ReactNode {
  const { context, kind, group } = props;
  const text = useText(messages);
  const label = useGroupLabel(context, kind, group);
  const boundCardId = boundCardIdOf(context.tab, group);
  const isLive = context.state.cards.some((card) => card.id === boundCardId);
  return (
    <>
      <div className={styles.detailLine}>
        <span className={styles.key}>{text.sameCard}</span>
        <button
          type={PLAIN_BUTTON}
          className={styles.dropdown}
          aria-haspopup
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            context.onOpenSameCard({
              tabId: context.tab.id,
              kind,
              anchor: { left: bounds.left, bottom: bounds.bottom },
            });
          }}
        >
          <i className={styles.dot} />
          {label}
          <Icon name={CHEVRON_ICON} size={SMALL_ICON} />
        </button>
        {changeTag(context.tab, kind, text)}
      </div>
      <div className={styles.detailLine}>
        <span className={styles.key}>{text.boundNow}</span>
        {isLive && boundCardId !== undefined ? (
          <>
            {text.boundAt} <CardChip cardId={boundCardId} state={context.state} />
          </>
        ) : (
          <span>{text.boundNext}</span>
        )}
      </div>
    </>
  );
}

function ExistingDetail(props: {
  readonly context: RowContext;
  readonly kind: string;
  readonly cardId: CardId;
}): ReactNode {
  const { context, kind, cardId } = props;
  const text = useText(messages);
  const startPicking = useLinks((state) => state.startPicking);
  const tag = changeTag(context.tab, kind, text);
  const target = context.state.cards.find((card) => card.id === cardId);
  if (target === undefined) {
    return (
      <div className={styles.detailLine} data-tone={DANGER}>
        {text.existingGone}
        {tag}
      </div>
    );
  }
  const isOwnCard = target.tabs.some((tab) => tab.id === context.tab.id);
  return (
    <div className={styles.detailLine}>
      <span className={styles.key}>{text.openInto}</span>
      {isOwnCard ? (
        <span>{text.ownCardTarget}</span>
      ) : (
        <CardChip cardId={cardId} state={context.state} />
      )}
      <button
        type={PLAIN_BUTTON}
        className={styles.textButton}
        onClick={() => startPicking({ tabId: context.tab.id, kind })}
      >
        {text.repick}
      </button>
      {tag}
    </div>
  );
}

function RuleDetail(props: {
  readonly context: RowContext;
  readonly kind: string;
  readonly rule: JumpRule;
  readonly isPicking: boolean;
}): ReactNode {
  const { context, kind, rule } = props;
  const text = useText(messages);
  if (props.isPicking) {
    return (
      <div className={styles.detailLine} data-tone={PICKING}>
        <Icon name={PICK_ICON} size={SMALL_ICON} />
        {text.pickHint}
        <span className={styles.spacer} />
        {text.escToCancel}
      </div>
    );
  }
  if (rule.target === 'bound') {
    return <BoundDetail context={context} kind={kind} group={rule.group} />;
  }
  if (rule.target === 'existing') {
    return <ExistingDetail context={context} kind={kind} cardId={rule.cardId} />;
  }
  return (
    <div className={styles.detailLine}>
      {text.newEveryTime}
      {changeTag(context.tab, kind, text)}
    </div>
  );
}

function TargetSegments(props: {
  readonly row: LinkRow;
  readonly rule: JumpRule;
  readonly factory: JumpRule | undefined;
  readonly isPicking: boolean;
}): ReactNode {
  const { row, rule, factory, isPicking } = props;
  const text = useText(messages);
  const actions = useLinkActions();
  const startPicking = useLinks((state) => state.startPicking);
  return (
    <div className={styles.segments}>
      {TARGET_OPTIONS.map((option) => {
        const isOn = isPicking ? option.target === 'existing' : rule.target === option.target;
        const choose = (): void => {
          if (option.target === 'existing') {
            startPicking(row);
            return;
          }
          actions.chooseTarget(row, option.target);
        };
        return (
          <button
            key={option.target}
            type={PLAIN_BUTTON}
            className={styles.segment}
            aria-pressed={isOn}
            onClick={choose}
          >
            <Icon name={option.icon} size={SMALL_ICON} />
            {text[option.label]}
            {factory?.target === option.target ? (
              <span className={styles.factoryMark}>{text.factoryMark}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** 联动设置里的一行：一种场景，三种目标并排选，下面写现在开到哪。 */
function KindRow(props: { readonly context: RowContext; readonly kind: string }): ReactNode {
  const { context, kind } = props;
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const picking = useLinks((state) => state.picking);
  const focusedRow = useLinks((state) => state.focusedRow);
  const focusRow = useLinks((state) => state.focusRow);
  const rule = ruleOf(context.tab, context.opens, kind);
  if (rule === undefined) {
    return null;
  }
  const row = { tabId: context.tab.id, kind };
  const isPicking = picking?.tabId === row.tabId && picking.kind === kind;
  const isFocused = focusedRow?.tabId === row.tabId && focusedRow.kind === kind;
  const shown = kindDisplay(runtime, kind);
  const color = linkColor(colorSlotOf(context.tab, context.opens, kind));
  return (
    <div
      className={styles.row}
      style={rowColorStyle(color)}
      data-link-row={kind}
      data-focused={isFocused}
      onPointerEnter={() => focusRow(row)}
    >
      <div className={styles.rowTop}>
        <span className={styles.kindName} title={kind}>
          <span className={styles.kindIcon}>
            <Icon name={shown.icon} size={ROW_ICON} />
          </span>
          <span className={styles.ellipsis}>{display(shown.title)}</span>
        </span>
        <TargetSegments
          row={row}
          rule={rule}
          factory={factoryRuleOf(context.opens, kind)}
          isPicking={isPicking}
        />
      </div>
      <div className={styles.detail}>
        <RuleDetail context={context} kind={kind} rule={rule} isPicking={isPicking} />
      </div>
    </div>
  );
}

/** 一个页签的各行：它的组件 `opens` 里声明的每种场景一行，按声明的顺序。 */
export function KindRows(props: RowContext): ReactNode {
  const text = useText(messages);
  const kinds = Object.keys(props.opens);
  if (kinds.length === 0) {
    return <div className={styles.empty}>{text.linksNoKinds}</div>;
  }
  return kinds.map((kind) => <KindRow key={kind} context={props} kind={kind} />);
}

/** 「同一张」多选：别的场景各一行，不是「新增后固定」的灰着；勾上的共用一张固定住的卡。 */
export function SameCardMenu(props: {
  readonly request: SameCardMenuRequest;
  readonly tab: ContentTabState;
  readonly opens: OpensDeclaration;
}): ReactNode {
  const { request, tab, opens } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useLinkActions();
  const group = ruleOf(tab, opens, request.kind);
  const mates = Object.keys(opens).filter((kind) => kind !== request.kind);
  const kindTitle = display(kindDisplay(runtime, request.kind).title);
  return (
    <div
      className={styles.menu}
      role={MENU_ROLE}
      style={{ left: request.anchor.left, top: request.anchor.bottom + MENU_GAP }}
      data-same-card-menu={request.kind}
    >
      <div className={styles.menuHeading}>
        {formatMessage(text.sameCardHeading, { kind: kindTitle })}
      </div>
      {mates.map((mate) => {
        const mateRule = ruleOf(tab, opens, mate);
        const isBound = mateRule?.target === 'bound';
        const isChecked = isBound && group?.target === 'bound' && mateRule.group === group.group;
        const shown = kindDisplay(runtime, mate);
        return (
          <button
            key={mate}
            type={PLAIN_BUTTON}
            role={CHECKBOX_ROLE}
            aria-checked={isChecked}
            disabled={!isBound}
            className={styles.menuItem}
            style={rowColorStyle(linkColor(colorSlotOf(tab, opens, mate)))}
            onClick={() => actions.toggleSameCard(request, mate)}
          >
            <span className={styles.checkbox} data-checked={isChecked}>
              {isChecked ? <Icon name={CHECK_ICON} size={SMALL_ICON} /> : null}
            </span>
            <span className={styles.kindIcon}>
              <Icon name={shown.icon} size={SMALL_ICON} />
            </span>
            {display(shown.title)}
            {isBound ? null : <span className={styles.menuNote}>{text.needsBound}</span>}
          </button>
        );
      })}
      {mates.length === 0 ? <div className={styles.menuHeading}>{text.onlyOneKind}</div> : null}
      <div className={styles.menuFoot}>{text.sameCardFoot}</div>
    </div>
  );
}
