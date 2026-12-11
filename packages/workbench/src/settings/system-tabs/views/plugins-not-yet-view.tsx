import { SettingsPane, SettingsTitle, useText, type ViewProps } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../messages.ts';
import settingsStyles from './settings-views.module.css';

/** 「插件」页签这一版的内容：只有一行「这一版还没有」（需求 0242）。 */
export function PluginsNotYetView(_props: ViewProps): ReactNode {
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.plugins} />
      <p className={settingsStyles.notYet}>{text.pluginsNotYet}</p>
    </SettingsPane>
  );
}
