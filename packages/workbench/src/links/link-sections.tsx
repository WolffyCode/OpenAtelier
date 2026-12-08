import {
  linksOfCard,
  ownRuleOf,
  ruleOf,
  type CanvasState,
  type CardState,
  type ContentTabState,
  type JumpLink,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import {
  formatMessage,
  type DisplayText,
  type OpensDeclaration,
  type TabId,
} from '@openatelier/sdk';
import { Icon, useDisplayText, useText } from '@openatelier/ui';
import { useMemo, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useWorkbench } from '../workbench-context.ts';
import { useLinkActions } from './link-actions.ts';
import {
  canvasKindsOf,
  choiceOf,
  mateStateOf,
  matesOf,
  type LinkChoice,
  type MateNote,
} from './link-choice.ts';
import {
  hasManyKinds,
  kindCountOf,
  kindTitle,
  opensLookupOf,
  useKindRef,
  useTabLook,
} from './link-display.ts';
import { useLinks, type LinkPanel, type LinkRow } from './link-store.ts';
import styles from './links.module.css';

type Text = ReturnType<typeof messages.pick>;

const PLAIN_BUTTON = 'button';
const RADIO_ROLE = 'radio';
const RADIOGROUP_ROLE = 'radiogroup';
const CHECKBOX_ROLE = 'checkbox';
const CHEVRON_ICON = 'chevron-right';
const RESET_ICON = 'rotate-ccw';
const WARN_ICON = 'triangle-alert';
const LOCATE_ICON = 'locate';
const CHECK_ICON = 'check';
const HEAD_ICON = 14;
const SMALL_ICON = 12;
const TINY_ICON = 11;
const CHECK_ICON_SIZE = 10;
const EMPTY_OPENS: OpensDeclaration = {};

const CHOICES = [
  { choice: 'new', label: 'choiceNew', hint: 'choiceNewHint' },
  { choice: 'bound', label: 'choiceBound', hint: 'choiceBoundHint' },
  { choice: 'together', label: 'choiceTogether', hint: 'choiceTogetherHint' },
  { choice: 'existing', label: 'choiceExisting', hint: 'choiceExistingHint' },
] as const satisfies readonly {
  readonly choice: LinkChoice;
  readonly label: keyof Text;
  readonly hint: keyof Text;
}[];

type ChoiceOptionSpec = (typeof CHOICES)[number];

/** 面板管的那些页签、它们所在的卡。 */
export interface PanelScope {
  readonly panel: LinkPanel;
  readonly state: CanvasState;
  readonly card: CardState;
  readonly tabs: readonly ContentTabState[];
}

/** 面板里的一种功能：哪个页签、它的组件的 `opens`、哪种场景、画布状态。 */
interface KindSpot {
  readonly tab: ContentTabState;
  readonly opens: OpensDeclaration;
  readonly kind: string;
  readonly state: CanvasState;
}

function rowOf(spot: KindSpot): LinkRow {
  return { tabId: spot.tab.id, kind: spot.kind };
}

function isSameRow(first: LinkRow | null, second: LinkRow): boolean {
  return first?.tabId === second.tabId && first.kind === second.kind;
}

// 刚选了「一起固定」还没勾的，面板上先显示成「一起固定」，规则还是原来的
function useShownChoice(spot: KindSpot): LinkChoice | undefined {
  const pending = useLinks((state) => state.pendingTogether);
  if (isSameRow(pending, rowOf(spot))) {
    return 'together';
  }
  return choiceOf(spot.tab, spot.opens, spot.kind);
}

// 跟它一起固定的候选：同一个页签里的别的功能（需求 0150 合进来后换成整张画布上的）
function mateCandidatesOf(spot: KindSpot): string[] {
  return canvasKindsOf(spot.opens).filter((kind) => kind !== spot.kind);
}

function useChoose(spot: KindSpot): (choice: LinkChoice) => void {
  const actions = useLinkActions();
  const holdTogether = useLinks((state) => state.holdTogether);
  const startPicking = useLinks((state) => state.startPicking);
  return (choice) => {
    const row = rowOf(spot);
    const actual = choiceOf(spot.tab, spot.opens, spot.kind);
    holdTogether(null);
    if (choice === 'existing') {
      startPicking(row);
      return;
    }
    if (choice === 'together') {
      // 规则先不动：勾上第一个才成组
      holdTogether(actual === 'together' ? null : row);
      return;
    }
    if (choice === actual) {
      return;
    }
    if (choice === 'new') {
      actions.chooseNew(row);
    } else {
      actions.chooseAlone(row);
    }
  };
}

function noteText(note: MateNote, context: { readonly text: Text; readonly who: string }): string {
  if (note.kind === 'new') {
    return context.text.mateNew;
  }
  if (note.kind === 'existing') {
    return context.text.mateExisting;
  }
  return formatMessage(context.text.mateWith, { who: context.who });
}

/** 多选清单的一行：页签图标和名字（那个页签有两种以上功能时后面灰字写功能名），没勾时下面写它现在是什么。 */
function MateCheck(props: { readonly spot: KindSpot; readonly mate: string }): ReactNode {
  const { spot, mate } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useLinkActions();
  const look = useTabLook()(spot.tab);
  const kindRef = useKindRef();
  const { isChecked, note } = mateStateOf(spot.tab, spot.opens, { kind: spot.kind, mate });
  const who = note?.kind === 'elsewhere' ? kindRef(spot.tab, note.with) : '';
  return (
    <button
      type={PLAIN_BUTTON}
      role={CHECKBOX_ROLE}
      aria-checked={isChecked}
      className={styles.mate}
      data-link-mate={mate}
      onClick={() => actions.toggleMate(rowOf(spot), mate)}
    >
      <span className={styles.box}>
        {isChecked ? <Icon name={CHECK_ICON} size={CHECK_ICON_SIZE} /> : null}
      </span>
      <Icon name={look.icon} size={SMALL_ICON} />
      <span className={styles.mateTab}>{formatMessage(text.quoted, { text: look.title })}</span>
      {hasManyKinds(runtime, spot.tab) ? (
        <span className={styles.mateKind}>{display(kindTitle(runtime, mate))}</span>
      ) : null}
      {note === undefined ? null : (
        <span className={styles.mateNote}>{noteText(note, { text, who })}</span>
      )}
    </button>
  );
}

function TogetherList(props: { readonly spot: KindSpot }): ReactNode {
  const text = useText(messages);
  return (
    <>
      <div className={styles.togetherLead}>{text.togetherLead}</div>
      <div className={styles.checklist}>
        {mateCandidatesOf(props.spot).map((mate) => (
          <MateCheck key={mate} spot={props.spot} mate={mate} />
        ))}
      </div>
    </>
  );
}

function ExistingResult(props: { readonly spot: KindSpot }): ReactNode {
  const { spot } = props;
  const text = useText(messages);
  const startPicking = useLinks((state) => state.startPicking);
  const rule = ruleOf(spot.tab, spot.opens, spot.kind);
  if (rule?.target !== 'existing') {
    return null;
  }
  const isLive = spot.state.cards.some((card) => card.id === rule.cardId);
  return (
    <div className={styles.result}>
      <span>{isLive ? text.existingAt : text.existingGone}</span>
      <button
        type={PLAIN_BUTTON}
        className={styles.textLink}
        onClick={() => startPicking(rowOf(spot))}
      >
        {text.repick}
      </button>
    </div>
  );
}

function ChoiceDetail(props: { readonly spot: KindSpot; readonly choice: LinkChoice }): ReactNode {
  const text = useText(messages);
  const own = ownRuleOf(props.spot.tab, props.spot.kind);
  const isAutoChanged = own?.target === 'bound' && own.autoChanged === true;
  return (
    <>
      {props.choice === 'together' ? <TogetherList spot={props.spot} /> : null}
      {props.choice === 'existing' ? <ExistingResult spot={props.spot} /> : null}
      {isAutoChanged ? (
        <div className={styles.warn}>
          <Icon name={WARN_ICON} size={SMALL_ICON} />
          <span>{text.autoChanged}</span>
        </div>
      ) : null}
    </>
  );
}

/** 四个单选项之一：选中的实心蓝点、白字加粗、浅灰底，下面接着它的细节；没选中的灰字，后面一句说明。 */
function ChoiceOption(props: {
  readonly spot: KindSpot;
  readonly option: ChoiceOptionSpec;
  readonly shown: LinkChoice;
}): ReactNode {
  const { spot, option } = props;
  const text = useText(messages);
  const choose = useChoose(spot);
  const isOn = props.shown === option.choice;
  const isOff = option.choice === 'together' && mateCandidatesOf(spot).length === 0;
  const isFactory = choiceOf({}, spot.opens, spot.kind) === option.choice;
  const hint = isOff ? text.choiceTogetherNone : text[option.hint];
  return (
    <div className={styles.option} data-on={isOn} data-off={isOff}>
      <button
        type={PLAIN_BUTTON}
        role={RADIO_ROLE}
        aria-checked={isOn}
        aria-disabled={isOff}
        className={styles.optionLine}
        data-choice={option.choice}
        onClick={() => (isOn || isOff ? undefined : choose(option.choice))}
      >
        <span className={styles.radio} />
        <span className={styles.optionLabel}>{text[option.label]}</span>
        {isFactory ? <span className={styles.factory}>{text.factoryMark}</span> : null}
        {isOn ? null : <span className={styles.optionHint}>{hint}</span>}
      </button>
      {isOn ? (
        <div className={styles.optionBody}>
          <ChoiceDetail spot={spot} choice={option.choice} />
        </div>
      ) : null}
    </div>
  );
}

/** 展开的段里一种功能：有两种以上功能时上面写功能名，下面四个单选项。 */
function KindChoices(props: { readonly spot: KindSpot; readonly isNamed: boolean }): ReactNode {
  const { spot } = props;
  const { runtime } = useWorkbench();
  const display = useDisplayText();
  const justSet = useLinks((state) => state.justSet);
  const focusRow = useLinks((state) => state.focusRow);
  const shown = useShownChoice(spot);
  if (shown === undefined) {
    return null;
  }
  const row = rowOf(spot);
  const title = display(kindTitle(runtime, spot.kind));
  return (
    <div
      className={styles.kind}
      data-link-row={spot.kind}
      data-just-set={isSameRow(justSet, row)}
      onPointerEnter={() => focusRow(row)}
    >
      {props.isNamed ? <div className={styles.kindName}>{title}</div> : null}
      <div role={RADIOGROUP_ROLE} aria-label={title} className={styles.options}>
        {CHOICES.map((option) => (
          <ChoiceOption key={option.choice} spot={spot} option={option} shown={shown} />
        ))}
      </div>
    </div>
  );
}

/** 收起的段里一种功能一行：写选的是哪一项，同组的写跟谁一起。 */
function KindSummary(props: { readonly spot: KindSpot; readonly isNamed: boolean }): ReactNode {
  const { spot } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const kindRef = useKindRef();
  const shown = useShownChoice(spot);
  const option = CHOICES.find((each) => each.choice === shown);
  if (option === undefined) {
    return null;
  }
  const mates = matesOf(spot.tab, spot.opens, spot.kind);
  const [firstMate] = mates;
  const who = firstMate === undefined ? '' : kindRef(spot.tab, firstMate);
  const summaryTemplate = mates.length > 1 ? text.summaryWithMany : text.summaryWith;
  const label =
    firstMate === undefined
      ? text[option.label]
      : formatMessage(summaryTemplate, { who, count: mates.length });
  return (
    <span className={styles.summaryRow}>
      {props.isNamed ? (
        <span className={styles.summaryName}>
          {formatMessage(text.kindLabel, { kind: display(kindTitle(runtime, spot.kind)) })}
        </span>
      ) : null}
      <span>{label}</span>
    </span>
  );
}

function componentNameOf(runtime: WorkbenchRuntime, componentId: string): DisplayText {
  const component = runtime.components.get(componentId);
  return component?.name ?? runtime.cardTypes.findByComponent(componentId)?.title ?? '';
}

interface SectionProps {
  readonly tab: ContentTabState;
  readonly scope: PanelScope;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}

/** 段头：展开收起的箭头、页签图标和名字、「· 当前」、组件名；改过时右边「恢复默认」。页签面板的段头不能点。 */
function SectionHead(props: SectionProps): ReactNode {
  const { tab, scope } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useLinkActions();
  const look = useTabLook()(tab);
  const isTabPanel = scope.panel.kind === 'tab';
  const isCurrent = scope.card.activeTabId === tab.id && scope.card.tabs.length > 1;
  const componentName = display(componentNameOf(runtime, tab.component));
  const isChanged = Object.keys(tab.jump ?? {}).length > 0;
  const label = (
    <>
      {isTabPanel ? null : (
        <span className={styles.chevron}>
          <Icon name={CHEVRON_ICON} size={HEAD_ICON} />
        </span>
      )}
      <Icon name={look.icon} size={HEAD_ICON} />
      <span className={styles.sectionTitle}>{look.title}</span>
      {isCurrent ? <span className={styles.current}>{text.currentTab}</span> : null}
      {componentName === look.title ? null : (
        <span className={styles.sectionKind}>{componentName}</span>
      )}
    </>
  );
  return (
    <div className={styles.sectionHead}>
      {isTabPanel ? (
        <div className={styles.sectionLabel}>{label}</div>
      ) : (
        <button
          type={PLAIN_BUTTON}
          aria-expanded={props.isOpen}
          className={styles.sectionLabel}
          onClick={props.onToggle}
        >
          {label}
        </button>
      )}
      {isChanged ? (
        <button
          type={PLAIN_BUTTON}
          className={styles.reset}
          title={text.resetRulesHint}
          onClick={() => actions.resetRules(tab.id)}
        >
          <Icon name={RESET_ICON} size={TINY_ICON} />
          {text.resetRules}
        </button>
      ) : null}
    </div>
  );
}

/** 一个页签一段：展开时每种功能一组单选项，收起时每种功能一行写选的是哪一项。 */
function TabSection(props: SectionProps): ReactNode {
  const { tab, scope, isOpen } = props;
  const { runtime } = useWorkbench();
  const hoverSection = useLinks((state) => state.hoverSection);
  const opens = runtime.components.get(tab.component)?.opens ?? EMPTY_OPENS;
  const isNamed = hasManyKinds(runtime, tab);
  const spots = canvasKindsOf(opens).map((kind) => ({ tab, opens, kind, state: scope.state }));
  return (
    <section
      className={styles.section}
      data-link-section={tab.id}
      data-open={isOpen}
      onPointerEnter={() => hoverSection(tab.id)}
      onPointerLeave={() => hoverSection(null)}
    >
      <SectionHead {...props} />
      {isOpen ? (
        <div className={styles.kinds}>
          {spots.map((spot) => (
            <KindChoices key={spot.kind} spot={spot} isNamed={isNamed} />
          ))}
        </div>
      ) : (
        <button type={PLAIN_BUTTON} className={styles.summary} onClick={props.onToggle}>
          {spots.map((spot) => (
            <KindSummary key={spot.kind} spot={spot} isNamed={isNamed} />
          ))}
        </button>
      )}
    </section>
  );
}

function IncomingRow(props: { readonly link: JumpLink; readonly state: CanvasState }): ReactNode {
  const { link } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useLinkActions();
  const look = useTabLook();
  const source = props.state.cards
    .flatMap((card) => card.tabs)
    .find((tab) => tab.id === link.fromTabId);
  if (source === undefined) {
    return null;
  }
  const { title, icon } = look(source);
  const kinds = link.kinds
    .map((kind) => formatMessage(text.quoted, { text: display(kindTitle(runtime, kind)) }))
    .join(text.listSeparator);
  return (
    <div className={styles.incomingRow}>
      <button
        type={PLAIN_BUTTON}
        className={styles.chip}
        title={text.locateCard}
        onClick={() => actions.locateCard(link.fromCardId)}
      >
        <Icon name={icon} size={SMALL_ICON} />
        <span className={styles.chipTitle}>{title}</span>
        <Icon name={LOCATE_ICON} size={TINY_ICON} />
      </button>
      {hasManyKinds(runtime, source) ? (
        <span>{formatMessage(text.incomingKinds, { kinds })}</span>
      ) : null}
    </div>
  );
}

/** 「开到这张卡的」：别的卡上哪些页签的规则指着这张卡。 */
function Incoming(props: { readonly state: CanvasState; readonly card: CardState }): ReactNode {
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const opensOf = useMemo(() => opensLookupOf(runtime), [runtime]);
  const incoming = linksOfCard(props.state, props.card.id, opensOf).incoming.filter(
    (link) => link.fromCardId !== props.card.id,
  );
  if (incoming.length === 0) {
    return null;
  }
  return (
    <div className={styles.incoming}>
      <div className={styles.incomingHeading}>{text.incomingHeading}</div>
      {incoming.map((link) => (
        <IncomingRow key={link.fromTabId} link={link} state={props.state} />
      ))}
    </div>
  );
}

// 整张卡的面板默认只展开当前页签；当前页签没功能就展开第一个有功能的
function defaultOpenOf(card: CardState, tabs: readonly ContentTabState[]): ReadonlySet<TabId> {
  const active = tabs.find((tab) => tab.id === card.activeTabId) ?? tabs[0];
  return new Set(active === undefined ? [] : [active.id]);
}

/**
 * 面板的主体：每个有功能的页签一段（按页签条的顺序），没功能的合成一行；整张卡的面板最后列「开到这张卡的」。
 */
export function PanelSections(props: { readonly scope: PanelScope }): ReactNode {
  const { scope } = props;
  const { runtime } = useWorkbench();
  const text = useText(messages);
  const look = useTabLook();
  const expandedTabIds = useLinks((state) => state.expandedTabIds);
  const toggleSection = useLinks((state) => state.toggleSection);
  const isTabPanel = scope.panel.kind === 'tab';
  const withKinds = scope.tabs.filter((tab) => kindCountOf(runtime, tab) > 0);
  const without = scope.tabs.filter((tab) => kindCountOf(runtime, tab) === 0);
  const shown = expandedTabIds ?? defaultOpenOf(scope.card, withKinds);
  const incoming = isTabPanel ? null : <Incoming state={scope.state} card={scope.card} />;
  if (withKinds.length === 0) {
    return (
      <>
        <div className={styles.empty}>{isTabPanel ? text.tabNoKinds : text.cardNoKinds}</div>
        {incoming}
      </>
    );
  }
  const names = without.map((tab) => look(tab).title).join(text.listSeparator);
  return (
    <>
      {withKinds.map((tab) => (
        <TabSection
          key={tab.id}
          tab={tab}
          scope={scope}
          isOpen={isTabPanel || shown.has(tab.id)}
          onToggle={() => toggleSection(tab.id, shown)}
        />
      ))}
      {without.length === 0 ? null : (
        <div className={styles.others}>
          {formatMessage(text.othersNoKinds, { count: without.length, names })}
        </div>
      )}
      {incoming}
    </>
  );
}
