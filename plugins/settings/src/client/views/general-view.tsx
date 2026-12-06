import type { ModelHandleOf } from '@openatelier/sdk';
import {
  SettingsPane,
  SettingsRow,
  SettingsSection,
  SettingsTitle,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { GENERAL_ROWS, type createGeneralModel } from '../models/general.ts';
import { revealCountOf } from '../models/revealed-row.ts';

/** 「通用」：现在只有版本和许可证，别的等能存设置了再加。 */
export function GeneralView(
  props: ViewProps<ModelHandleOf<ReturnType<typeof createGeneralModel>>>,
): ReactNode {
  const { version, license, revealed } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsPane>
      <SettingsTitle title={text.general} />
      <SettingsSection title={text.about}>
        <SettingsRow
          title={text.version}
          revealCount={revealCountOf(revealed, GENERAL_ROWS.version)}
        >
          {version ?? text.unreleased}
        </SettingsRow>
        <SettingsRow
          title={text.license}
          revealCount={revealCountOf(revealed, GENERAL_ROWS.license)}
        >
          {license}
        </SettingsRow>
      </SettingsSection>
    </SettingsPane>
  );
}
