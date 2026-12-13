import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  SettingsNotice,
  SettingsPane,
  SettingsSection,
  useDisplayText,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import {
  hasProblemAt,
  isChangedItem,
  type AppearanceTabState,
  type appearanceModelOf,
} from '../models/appearance.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import styles from './appearance-view.module.css';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';
import { useCopyConfigKey } from './config-key.ts';
import { ThemeTiles } from './theme-tiles.tsx';

type AppearanceHandle = ModelHandleOf<ReturnType<typeof appearanceModelOf>>;

const PLAIN_BUTTON = 'button';

/** 主题那一节底下一句：跟随系统时写用的是哪套，平时写只打磨深色、以后会多出几格。 */
function useThemeNote(state: AppearanceTabState): string {
  const text = useText(messages);
  const displayText = useDisplayText();
  if (!state.appearance.isSystem) {
    return text.themesMore;
  }
  return formatMessage(text.themeDescriptionSystem, {
    theme: displayText(state.appearance.theme.title),
  });
}

/** 主题一节（设置稿第 4.2 节）：一排新外壳的缩略样子；改过、文件里写错了时标题右边出「恢复默认」。 */
function ThemeSection(props: { readonly model: AppearanceHandle }): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const { values, tiles, appearance, revealed, problems } = state;
  const text = useText(messages);
  const note = useThemeNote(state);
  const canReset = isChangedItem(values, 'theme') || hasProblemAt(problems, 'theme');
  const reset = canReset ? (
    <button
      type={PLAIN_BUTTON}
      className={styles.linkButton}
      onClick={() => void model.dispatch('resetItems', { items: ['theme'] })}
    >
      {text.resetDefault}
    </button>
  ) : null;
  return (
    <SettingsSection title={text.themePanel} aside={reset} note={note}>
      <ThemeTiles
        state={{ tiles, chosen: values.theme, appearance }}
        revealCount={revealCountOf(revealed, 'theme')}
        onChoose={(theme) => void model.dispatch('setTheme', { theme })}
      />
    </SettingsSection>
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

/**
 * 「外观」（需求 0104，0287 换成设置稿第 4.2 节的样子）：这一层只有主题；「字体」是子页，那一行由设置画在这一层下面。改了马上生效。
 */
export function AppearanceView(props: ViewProps<AppearanceHandle>): ReactNode {
  const { problems, failure } = useModelState(props.model);
  return (
    <SettingsPane copyText={useCopyConfigKey(props.model)}>
      <ConfigProblems problems={problems} />
      <MissingThemeNotice model={props.model} />
      <SaveFailureNotice failure={failure} />
      <ThemeSection model={props.model} />
    </SettingsPane>
  );
}
