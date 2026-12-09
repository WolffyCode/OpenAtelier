import {
  appearanceConfig,
  DARK_THEME_ID,
  formatMessage,
  LIGHT_THEME_ID,
  type ResolvedAppearance,
  type ThemeDefinition,
  type ThemeKind,
} from '@openatelier/sdk';
import { Icon, joinClassNames, useDisplayText, useSettingsReveal, useText } from '@openatelier/ui';
import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { isSuspendedTheme, type ThemeTile } from '../models/appearance.ts';
import styles from './appearance-view.module.css';

const RADIOGROUP_ROLE = 'radiogroup';
const RADIO_ROLE = 'radio';
const PLAIN_BUTTON = 'button';
const CHECK_ICON = 'check';
const CHECK_ICON_SIZE = 12;
const THEME_CONFIG_KEY = `${appearanceConfig.category}.theme`;
const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/** 一格缩略图要的东西：现在正在用的外观、配置里选的是哪一格。 */
export interface ThemeTilesState {
  readonly tiles: readonly ThemeTile[];
  readonly chosen: string;
  readonly appearance: ResolvedAppearance;
}

/** 把一套主题的颜色放到缩略图上：缩略图里的样式照常写 var(--oa-…)，取到的是这一套的。 */
function themeVariablesOf(theme: ThemeDefinition | undefined): CSSProperties | undefined {
  if (theme === undefined) {
    return undefined;
  }
  const variables: Record<string, string> = {};
  for (const [name, value] of Object.entries(theme.colors)) {
    variables[`--oa-${name}`] = value;
  }
  return variables;
}

/** 用一套主题自己的颜色画的小窗口：外框、窄条、画布、两张卡、一行选中、一行代码。 */
function ThemeThumb(props: {
  readonly theme: ThemeDefinition | undefined;
  readonly isHalf?: boolean;
}): ReactNode {
  return (
    <span
      className={joinClassNames(styles.thumb, props.isHalf === true ? styles.thumbHalf : undefined)}
      style={themeVariablesOf(props.theme)}
      aria-hidden
    >
      <i className={styles.thumbTitle} />
      <span className={styles.thumbRail}>
        <i />
        <i />
        <i />
      </span>
      <span className={styles.thumbCanvas}>
        <span className={styles.thumbCard}>
          <i className={styles.thumbLine} />
          <i className={styles.thumbSelected} />
          <i className={joinClassNames(styles.thumbLine, styles.thumbShort)} />
          <i className={styles.thumbAccent} />
        </span>
        <span className={styles.thumbCard}>
          <i className={joinClassNames(styles.thumbLine, styles.thumbShort)} />
          <i className={styles.thumbKeyword} />
          <i className={styles.thumbString} />
          <i className={styles.thumbLine} />
        </span>
      </span>
    </span>
  );
}

function useKindName(): (kind: ThemeKind) => string {
  const text = useText(messages);
  return (kind) => (kind === 'light' ? text.kindLight : text.kindDark);
}

/** 一格下面那行小字：内置两套各一句，插件的写它是深是浅，跟随系统写系统现在是什么、用的哪套。 */
function useTileAbout(): (tile: ThemeTile, appearance: ResolvedAppearance) => string {
  const text = useText(messages);
  const displayText = useDisplayText();
  const kindName = useKindName();
  return (tile, appearance) => {
    if (tile.type === 'system') {
      const used = appearance.systemKind === 'light' ? tile.light : tile.dark;
      const theme = used === undefined ? '' : displayText(used.title);
      return formatMessage(text.themeSystemNow, { kind: kindName(appearance.systemKind), theme });
    }
    const builtInAbout: Readonly<Record<string, string>> = {
      [LIGHT_THEME_ID]: text.themeLightAbout,
      [DARK_THEME_ID]: text.themeDarkAbout,
    };
    return (
      builtInAbout[tile.value] ??
      formatMessage(text.themePluginAbout, { kind: kindName(tile.theme.kind) })
    );
  };
}

/** 这一格正在用：选的是它，或者它在替选不到的主题；跟随系统那一格只看是不是跟随系统。 */
function isTileInUse(tile: ThemeTile, appearance: ResolvedAppearance): boolean {
  if (tile.type === 'system') {
    return appearance.isSystem;
  }
  return !appearance.isSystem && appearance.theme.id === tile.value;
}

function TileButton(props: {
  readonly tile: ThemeTile;
  readonly state: ThemeTilesState;
  readonly isFocusTarget: boolean;
  readonly onChoose: (value: string) => void;
}): ReactNode {
  const { tile, state } = props;
  const text = useText(messages);
  const displayText = useDisplayText();
  const aboutOf = useTileAbout();
  const isInUse = isTileInUse(tile, state.appearance);
  const isStandIn = isInUse && state.appearance.missingThemeId !== null;
  const isSuspended = isSuspendedTheme(tile.value);
  const title = tile.type === 'system' ? text.themeSystem : displayText(tile.theme.title);
  return (
    <button
      type={PLAIN_BUTTON}
      role={RADIO_ROLE}
      aria-checked={state.chosen === tile.value}
      tabIndex={props.isFocusTarget ? 0 : -1}
      className={styles.tile}
      data-theme-tile={tile.value}
      disabled={isSuspended}
      onClick={() => props.onChoose(tile.value)}
    >
      <span className={styles.tileCheck} aria-hidden>
        <Icon name={CHECK_ICON} size={CHECK_ICON_SIZE} />
      </span>
      <span className={styles.thumbFrame}>
        {tile.type === 'system' ? (
          <>
            <ThemeThumb theme={tile.light} />
            <ThemeThumb theme={tile.dark} isHalf />
          </>
        ) : (
          <ThemeThumb theme={tile.theme} />
        )}
      </span>
      <span className={styles.tileName}>
        <span>{title}</span>
        {isInUse ? (
          <span className={styles.inUse}>{isStandIn ? text.themeStandIn : text.themeInUse}</span>
        ) : null}
      </span>
      <span className={styles.tileAbout}>{aboutOf(tile, state.appearance)}</span>
      {isSuspended ? <span className={styles.tileNote}>{text.themeSuspended}</span> : null}
    </button>
  );
}

/** 方向键在几格之间换并选上：radiogroup 的规矩；拦下来，设置页就不拿它去挪焦点。 */
function arrowHandlerOf(
  tiles: readonly ThemeTile[],
  onChoose: (value: string) => void,
): (event: KeyboardEvent<HTMLDivElement>) => void {
  return (event) => {
    const step = ARROW_STEPS[event.key];
    const focused = event.target instanceof HTMLElement ? event.target.dataset['themeTile'] : null;
    const index = tiles.findIndex((tile) => tile.value === focused);
    if (step === undefined || index < 0) {
      return;
    }
    event.preventDefault();
    const next = tiles[(index + step + tiles.length) % tiles.length];
    if (next !== undefined) {
      onChoose(next.value);
      event.currentTarget
        .querySelector<HTMLElement>(`[data-theme-tile="${CSS.escape(next.value)}"]`)
        ?.focus();
    }
  };
}

/** 主题那一块：说明、配置名、恢复默认，下面一排缩略图（需求 0104）。 */
export function ThemeTiles(props: {
  readonly state: ThemeTilesState;
  readonly revealCount: number;
  /** 名字后面的标记（改过）和恢复默认的按钮。 */
  readonly marks: ReactNode;
  readonly onChoose: (value: string) => void;
}): ReactNode {
  const { state, onChoose } = props;
  const text = useText(messages);
  const displayText = useDisplayText();
  const blockRef = useRef<HTMLDivElement>(null);
  useSettingsReveal(blockRef, props.revealCount);
  const description = state.appearance.isSystem
    ? formatMessage(text.themeDescriptionSystem, {
        theme: displayText(state.appearance.theme.title),
      })
    : text.themeDescription;
  const choosable = state.tiles.filter((tile) => !isSuspendedTheme(tile.value));
  // Tab 只停在能选的格上：选中的那一格；它停用了或主题不在了，就停在正在用的，再不行停第一格
  const focusTarget =
    choosable.find((tile) => tile.value === state.chosen) ??
    choosable.find((tile) => isTileInUse(tile, state.appearance)) ??
    choosable[0];
  return (
    <div ref={blockRef} className={styles.themeBlock}>
      <div className={styles.themeHead}>
        <span className={styles.themeDescription}>{description}</span>
        <code className={styles.configKey}>{THEME_CONFIG_KEY}</code>
        {props.marks}
      </div>
      <div
        role={RADIOGROUP_ROLE}
        aria-label={text.themePanel}
        className={styles.tiles}
        onKeyDown={arrowHandlerOf(choosable, onChoose)}
      >
        {state.tiles.map((tile) => (
          <TileButton
            key={tile.value}
            tile={tile}
            state={state}
            isFocusTarget={tile === focusTarget}
            onChoose={onChoose}
          />
        ))}
      </div>
      <p className={styles.moreHint}>{text.themesMore}</p>
    </div>
  );
}
