import type { ModelHandleOf } from '@openatelier/sdk';
import {
  SettingsPane,
  SettingsRow,
  SettingsNotice,
  Switch,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { configMessages } from '../../../i18n/config.ts';
import { TOGGLE_KEY } from '../../shared/index.ts';
import type { configModel } from '../models/config.ts';

export function ConfigView(props: ViewProps<ModelHandleOf<typeof configModel>>): ReactNode {
  const { isOn, failure } = useModelState(props.model);
  const text = useText(configMessages);
  return (
    <SettingsPane>
      {failure === null ? null : <SettingsNotice text={text.failure}>{failure}</SettingsNotice>}
      <SettingsRow title={text.toggle} configKey={TOGGLE_KEY}>
        <Switch
          label={text.toggle}
          isOn={isOn}
          onChange={(next) => void props.model.dispatch('set', { isOn: next })}
        />
      </SettingsRow>
    </SettingsPane>
  );
}
