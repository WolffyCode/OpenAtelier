import {
  formatMessage,
  generalConfig,
  type ModelHandleOf,
  type StartupCanvas,
} from '@openatelier/sdk';
import {
  SettingsPane,
  SettingsPanel,
  SettingsPanels,
  SettingsRow,
  SettingsSelect,
  SettingsTitle,
  useModelState,
  useText,
  VersionTag,
  type SettingsOption,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { GENERAL_ROWS, type createGeneralModel, type LanguageChoice } from '../models/general.ts';
import { revealCountOf } from '../models/revealed-row.ts';
import { ConfigProblems, SaveFailureNotice } from './config-notices.tsx';

type GeneralHandle = ModelHandleOf<ReturnType<typeof createGeneralModel>>;

// 每种语言写它自己的名字：界面换成了看不懂的语言也找得回来
const CHINESE_NAME = '简体中文';
const ENGLISH_NAME = 'English';

/** 存进配置文件的一项在文件里叫什么：`<分类>.<名字>`，手改文件时好找（需求 0081）。 */
function configKeyOf(field: 'language' | 'startup'): string {
  return `${generalConfig.category}.${field}`;
}

function StartupAndLanguage(props: { readonly model: GeneralHandle }): ReactNode {
  const { model } = props;
  const { language, startup, revealed } = useModelState(model);
  const text = useText(messages);
  const languages: readonly SettingsOption<LanguageChoice>[] = [
    { value: 'system', label: text.languageSystem },
    { value: 'zh-CN', label: CHINESE_NAME },
    { value: 'en', label: ENGLISH_NAME },
  ];
  const startups: readonly SettingsOption<StartupCanvas>[] = [
    { value: 'last-canvas', label: text.startupLastCanvas },
    { value: 'first-canvas', label: text.startupFirstCanvas },
  ];
  return (
    <SettingsPanel title={text.startupAndLanguage}>
      <SettingsRow
        title={text.language}
        description={text.languageDescription}
        configKey={configKeyOf('language')}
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
        configKey={configKeyOf('startup')}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.startup)}
      >
        <SettingsSelect
          label={text.startup}
          value={startup}
          options={startups}
          onChange={(next) => void model.dispatch('setStartup', { startup: next })}
        />
      </SettingsRow>
    </SettingsPanel>
  );
}

// 本机 host 报了它还认最老第几级才写，没报只写现在这一级（需求 0111）
function apiLevelText(
  text: ReturnType<typeof messages.pick>,
  state: { readonly api: number; readonly minApi: number | null },
): string {
  if (state.minApi === null) {
    return formatMessage(text.apiLevelNow, { level: state.api });
  }
  return formatMessage(text.apiLevelWithMin, { level: state.api, min: state.minApi });
}

/** 「关于」：软件版本和通道、插件接口级别、构建（本机开发构建才有）、许可证。 */
function About(props: { readonly model: GeneralHandle }): ReactNode {
  const state = useModelState(props.model);
  const text = useText(messages);
  const { version, channel, build, license, revealed } = state;
  return (
    <SettingsPanel title={text.about}>
      <SettingsRow
        title={text.version}
        description={text.versionDescription}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.version)}
      >
        <VersionTag version={version} appChannel={channel} />
      </SettingsRow>
      <SettingsRow
        title={text.pluginApiLevel}
        description={text.pluginApiLevelDescription}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.api)}
      >
        {apiLevelText(text, state)}
      </SettingsRow>
      {build === null ? null : (
        <SettingsRow
          title={text.build}
          description={text.buildDescription}
          revealCount={revealCountOf(revealed, GENERAL_ROWS.build)}
        >
          {build}
        </SettingsRow>
      )}
      <SettingsRow
        title={text.license}
        description={text.licenseDescription}
        revealCount={revealCountOf(revealed, GENERAL_ROWS.license)}
      >
        {license}
      </SettingsRow>
    </SettingsPanel>
  );
}

/** 「通用」：语言、打开时显示、「关于」，两块面板，卡够宽时并排（需求 0081）。有功能接的才放上来。 */
export function GeneralView(props: ViewProps<GeneralHandle>): ReactNode {
  const { problems, failure } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.general} />
      <ConfigProblems problems={problems} />
      <SaveFailureNotice failure={failure} />
      <SettingsPanels>
        <StartupAndLanguage model={props.model} />
        <About model={props.model} />
      </SettingsPanels>
    </SettingsPane>
  );
}
