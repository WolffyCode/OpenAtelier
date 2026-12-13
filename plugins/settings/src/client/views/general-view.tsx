import { generalConfig, type ModelHandleOf, type StartupCanvas } from '@openatelier/sdk';
import {
  SegmentedControl,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  useModelState,
  useText,
  type SettingsOption,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import {
  GENERAL_ROWS,
  isChangedGeneralItem,
  type createGeneralModel,
  type GeneralItem,
  type LanguageChoice,
} from '../models/general.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';
import { configKeyOf, useCopyConfigKey } from './config-key.ts';

type GeneralHandle = ModelHandleOf<ReturnType<typeof createGeneralModel>>;

// 每种语言写它自己的名字：界面换成了看不懂的语言也找得回来
const CHINESE_NAME = '简体中文';
const ENGLISH_NAME = 'English';

/** 一行的「改过」：跟默认比、提示里写默认是什么、恢复就是从配置文件里删掉这一项。 */
function useGeneralChange(model: GeneralHandle) {
  const state = useModelState(model);
  return (item: GeneralItem, defaultText: string) => ({
    isChanged: isChangedGeneralItem(state, item),
    defaultText,
    onReset: () => void model.dispatch('resetItems', { items: [item] }),
  });
}

function StartupAndLanguage(props: { readonly model: GeneralHandle }): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const { language, startup, revealed } = state;
  const text = useText(messages);
  const changeOf = useGeneralChange(model);
  const languages: readonly SettingsOption<LanguageChoice>[] = [
    { value: 'system', label: text.languageSystem },
    { value: 'zh-CN', label: CHINESE_NAME },
    { value: 'en', label: ENGLISH_NAME },
  ];
  const startups: readonly SettingsOption<StartupCanvas>[] = [
    { value: 'last-canvas', label: text.startupLastCanvas },
    { value: 'first-canvas', label: text.startupFirstCanvas },
  ];
  const changed = Object.values(GENERAL_ROWS).filter((item) => isChangedGeneralItem(state, item));
  return (
    <SettingsSection
      title={text.startupAndLanguage}
      onResetAll={
        changed.length === 0
          ? undefined
          : () => void model.dispatch('resetItems', { items: changed })
      }
    >
      <SettingsRow
        title={text.language}
        description={text.languageDescription}
        configKey={configKeyOf(generalConfig.category, GENERAL_ROWS.language)}
        change={changeOf(GENERAL_ROWS.language, text.languageSystem)}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.language)}
      >
        <SettingsSelect
          label={text.language}
          value={language}
          options={languages}
          onChange={(next) => void model.dispatch('setLanguage', { language: next })}
        />
      </SettingsRow>
      <SettingsRow
        title={text.startup}
        description={text.startupDescription}
        configKey={configKeyOf(generalConfig.category, GENERAL_ROWS.startup)}
        change={changeOf(GENERAL_ROWS.startup, text.startupLastCanvas)}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.startup)}
      >
        <SegmentedControl
          label={text.startup}
          value={startup}
          options={startups}
          onChange={(next) => void model.dispatch('setStartup', { startup: next })}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * 「通用」（设置稿第 4.1 节）：一节「启动和语言」，配置文件出问题的提示在最上面；版本那几行在「系统 › 关于」（需求 0288）。
 * 有功能接的才放上来。
 */
export function GeneralView(props: ViewProps<GeneralHandle>): ReactNode {
  const { problems, failure } = useModelState(props.model);
  return (
    <SettingsPane copyText={useCopyConfigKey(props.model)}>
      <ConfigProblems problems={problems} />
      <SaveFailureNotice failure={failure} />
      <StartupAndLanguage model={props.model} />
    </SettingsPane>
  );
}
