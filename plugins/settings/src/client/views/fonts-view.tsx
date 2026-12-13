import {
  appearanceConfig,
  DEFAULT_CODE_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
  formatMessage,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  NumberStepper,
  SettingsDrillRow,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { CSSProperties, ReactNode } from 'react';
import { messages } from '../messages.ts';
import {
  clampFontSize,
  defaultValueOf,
  FONT_ITEMS,
  hasProblemAt,
  isChangedItem,
  type FontNameItem,
  type FontSizeItem,
} from '../models/appearance.ts';
import type { fontsModelOf } from '../models/fonts.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import styles from './appearance-view.module.css';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';
import { configKeyOf, useCopyConfigKey } from './config-key.ts';

type FontsHandle = ModelHandleOf<ReturnType<typeof fontsModelOf>>;

const PIXELS = 'px';
const CODE_SAMPLE = 'const answer = 42;';
const UI_FONT: FontNameItem = 'uiFont';
const CODE_FONT: FontNameItem = 'codeFont';
const UI_SIZE: FontSizeItem = 'uiFontSize';
const CONTENT_SIZE: FontSizeItem = 'contentFontSize';
const CODE_SIZE: FontSizeItem = 'codeFontSize';
const STACKS: Readonly<Record<FontNameItem, string>> = {
  uiFont: DEFAULT_UI_FONT_STACK,
  codeFont: DEFAULT_CODE_FONT_STACK,
};

/** 用这个字体写字：自己填的接在默认的字体栈前面，跟真用的时候一样（这台设备没有的落到后面）。 */
export function fontStyleOf(item: FontNameItem, font: string): CSSProperties {
  return { fontFamily: font === '' ? STACKS[item] : `${font}, ${STACKS[item]}` };
}

/** 字体那一行右边写的：默认写「系统默认」「默认」，自己选的写字体名。 */
export function useFontLabel(): (item: FontNameItem, font: string) => string {
  const text = useText(messages);
  const defaults = { uiFont: text.uiFontDefault, codeFont: text.codeFontDefault };
  return (item, font) => (font === '' ? defaults[item] : font);
}

/** 界面字体、代码字体：往下一层挑，右边用那个字体写它的名字。 */
function FontNameRow(props: {
  readonly model: FontsHandle;
  readonly item: FontNameItem;
}): ReactNode {
  const { model, item } = props;
  const { values, revealed, problems } = useModelState(model);
  const text = useText(messages);
  const labelOf = useFontLabel();
  const descriptions = { uiFont: text.uiFontDescription, codeFont: text.codeFontDescription };
  return (
    <SettingsDrillRow
      title={text[item]}
      description={descriptions[item]}
      value={<span style={fontStyleOf(item, values[item])}>{labelOf(item, values[item])}</span>}
      isChanged={isChangedItem(values, item) || hasProblemAt(problems, item)}
      revealCount={revealCountOf(revealed, item)}
      onOpen={() => void model.dispatch('chooseFont', { item })}
    />
  );
}

function useSizeDescription(item: FontSizeItem, model: FontsHandle): string {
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

/** 三个字号：「− 值 +」px；改过、文件里写错了能恢复默认。 */
function FontSizeRow(props: {
  readonly model: FontsHandle;
  readonly item: FontSizeItem;
}): ReactNode {
  const { model, item } = props;
  const { values, revealed, problems } = useModelState(model);
  const text = useText(messages);
  const isBad = hasProblemAt(problems, item);
  return (
    <SettingsRow
      title={text[item]}
      tags={isBad ? <span className={styles.tagBad}>{text.badInFile}</span> : null}
      description={useSizeDescription(item, model)}
      configKey={configKeyOf(appearanceConfig.category, item)}
      change={{
        isChanged: isChangedItem(values, item) || isBad,
        defaultText: formatMessage(text.pixels, { size: defaultValueOf(item) }),
        onReset: () => void model.dispatch('resetItems', { items: [item] }),
      }}
      revealCount={revealCountOf(revealed, item)}
    >
      <NumberStepper
        label={text[item]}
        value={values[item]}
        clamp={(size) => clampFontSize(item, size)}
        unit={PIXELS}
        onChange={(size) => void model.dispatch('setFontSize', { item, size })}
      />
    </SettingsRow>
  );
}

/** 预览小卡：标题用界面字号、一段正文用内容字号、一行代码用代码字号，下面写三个字号。 */
function FontsPreview(props: { readonly model: FontsHandle }): ReactNode {
  const { values } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsSection title={text.fontsPreview} note={text.fontsPreviewNote}>
      <div className={styles.preview} aria-hidden>
        <span className={styles.previewTitle}>{text.fontsPreviewTitle}</span>
        <span className={styles.previewBody}>{text.fontsPreviewBody}</span>
        <code className={styles.previewCode}>{CODE_SAMPLE}</code>
        <span className={styles.previewSizes}>
          {formatMessage(text.fontsPreviewSizes, {
            ui: values.uiFontSize,
            content: values.contentFontSize,
            code: values.codeFontSize,
          })}
        </span>
      </div>
    </SettingsSection>
  );
}

/**
 * 「外观 › 字体」（设置稿第 4.2.1 节）：界面、内容、代码三节和预览；「界面」右边有改过的才出「全部恢复默认」，五项一起恢复。
 */
export function FontsView(props: ViewProps<FontsHandle>): ReactNode {
  const { model } = props;
  const { values, problems, failure } = useModelState(model);
  const text = useText(messages);
  const changed = FONT_ITEMS.filter(
    (item) => isChangedItem(values, item) || hasProblemAt(problems, item),
  );
  const resetAll =
    changed.length === 0 ? undefined : () => void model.dispatch('resetItems', { items: changed });
  return (
    <SettingsPane copyText={useCopyConfigKey(model)}>
      <ConfigProblems problems={problems} />
      <SaveFailureNotice failure={failure} />
      <SettingsSection title={text.fontsUi} onResetAll={resetAll}>
        <FontNameRow model={model} item={UI_FONT} />
        <FontSizeRow model={model} item={UI_SIZE} />
      </SettingsSection>
      <SettingsSection title={text.fontsContent}>
        <FontSizeRow model={model} item={CONTENT_SIZE} />
      </SettingsSection>
      <SettingsSection title={text.fontsCode}>
        <FontNameRow model={model} item={CODE_FONT} />
        <FontSizeRow model={model} item={CODE_SIZE} />
      </SettingsSection>
      <FontsPreview model={model} />
    </SettingsPane>
  );
}
