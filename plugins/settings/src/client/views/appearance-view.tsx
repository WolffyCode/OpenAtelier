import {
  appearanceConfig,
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
  formatMessage,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  IconButton,
  SettingsFontPicker,
  SettingsNotice,
  SettingsPane,
  SettingsPanel,
  SettingsPanels,
  SettingsRow,
  SettingsTitle,
  useDisplayText,
  useModelState,
  useText,
  type SettingsFontChoice,
  type SettingsFontPickerProps,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import {
  clampFontSize,
  FONT_ITEMS,
  hasProblemAt,
  isChangedItem,
  isFontNameItem,
  type appearanceModel,
  type AppearanceItem,
  type FontNameItem,
  type FontSizeItem,
} from '../models/appearance.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import styles from './appearance-view.module.css';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';
import {
  CODE_FONT_CANDIDATES,
  UI_FONT_CANDIDATES,
  type FontCandidate,
  type FontPlace,
} from './font-choices.ts';
import { FontSizeStepper } from './font-size-stepper.tsx';
import { ThemeTiles } from './theme-tiles.tsx';

type AppearanceHandle = ModelHandleOf<typeof appearanceModel>;

const RESET_ICON = 'rotate-ccw';
const RESET_ICON_SIZE = 13;
const PLAIN_BUTTON = 'button';
const SANS_SERIF = 'sans-serif';
const MONOSPACE = 'monospace';

/** 存进配置文件的一项在文件里叫什么：`appearance.<名字>`，手改时好找。 */
function configKeyOf(item: AppearanceItem): string {
  return `${appearanceConfig.category}.${item}`;
}

/** 一行名字后面的标记：改过、文件里写错了；右边的恢复默认改过或写错了才能点。 */
function useItemMarks(model: AppearanceHandle, item: AppearanceItem) {
  const { values, problems } = useModelState(model);
  const text = useText(messages);
  const isChanged = isChangedItem(values, item);
  const isBad = hasProblemAt(problems, item);
  const canReset = isChanged || isBad;
  return {
    tags: (
      <>
        {isChanged ? <span className={styles.tagChanged}>{text.changed}</span> : null}
        {isBad ? <span className={styles.tagBad}>{text.badInFile}</span> : null}
      </>
    ),
    // 没改过时占着位置不显示，几行的控件才对得齐
    reset: (
      <IconButton
        icon={RESET_ICON}
        iconSize={RESET_ICON_SIZE}
        label={text.resetDefault}
        className={styles.reset}
        data-shown={canReset}
        disabled={!canReset}
        onClick={() => void model.dispatch('resetItems', { items: [item] })}
      />
    ),
  };
}

function usePlaceText(): (place: FontPlace) => string {
  const text = useText(messages);
  const sentences: Readonly<Record<FontPlace, string>> = {
    mac: text.fontOnMac,
    windows: text.fontOnWindows,
    windows11: text.fontOnWindows11,
    both: text.fontOnBoth,
  };
  return (place) => sentences[place];
}

/** 两个字体下拉框各自的候选、默认那一项和后备字体。 */
function useFontPickerSetup(
  item: FontNameItem,
): Omit<SettingsFontPickerProps, 'value' | 'onChange'> {
  const text = useText(messages);
  const placeText = usePlaceText();
  const choicesOf = (candidates: readonly FontCandidate[]): readonly SettingsFontChoice[] =>
    candidates.map(({ value, label, place }) => ({ value, label, hint: placeText(place) }));
  const label = text[item];
  const texts = {
    custom: text.fontCustom,
    customTyped: text.fontCustomTyped,
    customSaved: text.fontCustomSaved,
    expand: formatMessage(text.fontExpand, { name: label }),
  };
  if (item === 'uiFont') {
    return {
      label,
      placeholder: text.uiFontDefault,
      defaultChoice: { label: text.uiFontDefault, hint: text.uiFontDefaultHint },
      choices: choicesOf(UI_FONT_CANDIDATES),
      defaultStack: DEFAULT_UI_FONT_STACK,
      genericFamily: SANS_SERIF,
      texts,
    };
  }
  return {
    label,
    placeholder: text.codeFontPlaceholder,
    defaultChoice: { label: text.codeFontDefault, hint: text.codeFontDefaultHint },
    choices: choicesOf(CODE_FONT_CANDIDATES),
    defaultStack: DEFAULT_CODE_FONT_STACK,
    genericFamily: MONOSPACE,
    texts,
  };
}

function FontNameRow(props: {
  readonly model: AppearanceHandle;
  readonly item: FontNameItem;
}): ReactNode {
  const { model, item } = props;
  const { values, revealed } = useModelState(model);
  const text = useText(messages);
  const marks = useItemMarks(model, item);
  const setup = useFontPickerSetup(item);
  const descriptions: Readonly<Record<FontNameItem, string>> = {
    uiFont: text.uiFontDescription,
    codeFont: text.codeFontDescription,
  };
  return (
    <SettingsRow
      title={text[item]}
      tags={marks.tags}
      description={descriptions[item]}
      configKey={configKeyOf(item)}
      revealCount={revealCountOf(revealed, item)}
    >
      {marks.reset}
      <SettingsFontPicker
        {...setup}
        value={values[item]}
        onChange={(font) => void model.dispatch('setFont', { item, font })}
      />
    </SettingsRow>
  );
}

function useSizeDescription(item: FontSizeItem, model: AppearanceHandle): string {
  const { appearance } = useModelState(model);
  const text = useText(messages);
  if (item !== 'uiFontSize') {
    const descriptions = {
      contentFontSize: text.contentFontSizeDescription,
      codeFontSize: text.codeFontSizeDescription,
    };
    return descriptions[item];
  }
  const { text: sizes, rows } = appearance;
  return formatMessage(text.uiFontSizeDescription, {
    xs: sizes.xs,
    sm: sizes.sm,
    base: sizes.base,
    lg: sizes.lg,
    compact: rows.compact,
    regular: rows.regular,
  });
}

function FontSizeRow(props: {
  readonly model: AppearanceHandle;
  readonly item: FontSizeItem;
}): ReactNode {
  const { model, item } = props;
  const { values, revealed } = useModelState(model);
  const text = useText(messages);
  const marks = useItemMarks(model, item);
  return (
    <SettingsRow
      title={text[item]}
      tags={marks.tags}
      description={useSizeDescription(item, model)}
      configKey={configKeyOf(item)}
      revealCount={revealCountOf(revealed, item)}
    >
      {marks.reset}
      <FontSizeStepper
        label={text[item]}
        value={values[item]}
        clamp={(size) => clampFontSize(item, size)}
        texts={{ smaller: text.sizeSmaller, larger: text.sizeLarger }}
        onChange={(size) => void model.dispatch('setFontSize', { item, size })}
      />
    </SettingsRow>
  );
}

function FontPanel(props: { readonly model: AppearanceHandle }): ReactNode {
  const { model } = props;
  const { values } = useModelState(model);
  const text = useText(messages);
  const hasChanged = FONT_ITEMS.some((item) => isChangedItem(values, item));
  const resetAll = (
    <button
      type={PLAIN_BUTTON}
      className={styles.linkButton}
      disabled={!hasChanged}
      onClick={() => void model.dispatch('resetItems', { items: [...FONT_ITEMS] })}
    >
      {text.resetAllDefaults}
    </button>
  );
  return (
    <SettingsPanel title={text.fontPanel} aside={resetAll}>
      {FONT_ITEMS.map((item) =>
        isFontNameItem(item) ? (
          <FontNameRow key={item} model={model} item={item} />
        ) : (
          <FontSizeRow key={item} model={model} item={item} />
        ),
      )}
    </SettingsPanel>
  );
}

function ThemePanel(props: { readonly model: AppearanceHandle }): ReactNode {
  const { model } = props;
  const { values, tiles, appearance, revealed } = useModelState(model);
  const text = useText(messages);
  const marks = useItemMarks(model, 'theme');
  return (
    <SettingsPanel title={text.themePanel} aside={text.themePanelAside}>
      <ThemeTiles
        state={{ tiles, chosen: values.theme, appearance }}
        revealCount={revealCountOf(revealed, 'theme')}
        marks={
          <>
            {marks.tags}
            {marks.reset}
          </>
        }
        onChoose={(theme) => void model.dispatch('setTheme', { theme })}
      />
    </SettingsPanel>
  );
}

/** 选的主题没登记（插件没装或卸了）：现在先用哪一套，配置没动。 */
function MissingThemeNotice(props: { readonly model: AppearanceHandle }): ReactNode {
  const { appearance } = useModelState(props.model);
  const text = useText(messages);
  const displayText = useDisplayText();
  if (appearance.missingThemeId === null) {
    return null;
  }
  const sentence = formatMessage(text.themeMissing, {
    id: appearance.missingThemeId,
    kind: appearance.kind === 'light' ? text.kindLight : text.kindDark,
    theme: displayText(appearance.theme.title),
  });
  return <SettingsNotice text={sentence} />;
}

/** 「外观」（需求 0104）：主题一排缩略图、字体五行，两块面板，卡够宽时并排。改了马上生效。 */
export function AppearanceView(props: ViewProps<AppearanceHandle>): ReactNode {
  const { problems, failure } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.appearance} aside={text.appearanceAside} />
      <ConfigProblems problems={problems} />
      <MissingThemeNotice model={props.model} />
      <SaveFailureNotice failure={failure} />
      <SettingsPanels>
        <ThemePanel model={props.model} />
        <FontPanel model={props.model} />
      </SettingsPanels>
    </SettingsPane>
  );
}
