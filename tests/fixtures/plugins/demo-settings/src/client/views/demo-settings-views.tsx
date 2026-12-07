import type { ModelHandle, ModelHandleOf } from '@openatelier/sdk';
import {
  Button,
  SettingsList,
  SettingsListItem,
  SettingsPane,
  SettingsNotice,
  SettingsRow,
  SettingsSection,
  SettingsTitle,
  Switch,
  useIsOpenNext,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { LIVE_MATCH_KEY } from '../../shared/index.ts';
import { messages } from '../../../i18n/messages.ts';
import { LEVEL_ITEMS, LEVEL_KIND, type levelModel } from '../models/level.ts';
import type { createToggleModel } from '../models/toggle.ts';

type ToggleViewProps = ViewProps<
  ModelHandle<
    { isOn: boolean; failure?: string | null },
    ReturnType<typeof createToggleModel>['commands']
  >
>;
type TitleKey = 'single' | 'left' | 'top';

/** 一个标题、一行带开关的设置。 */
export function createToggleView(titleKey: TitleKey): (props: ToggleViewProps) => ReactNode {
  return function ToggleView(props) {
    const { isOn, failure } = useModelState(props.model);
    const text = useText(messages);
    return (
      <SettingsPane>
        <SettingsTitle title={text[titleKey]} />
        {failure ? <SettingsNotice text={text.saveFailed}>{failure}</SettingsNotice> : null}
        <SettingsSection>
          <SettingsRow
            title={text.live}
            description={text.liveDescription}
            {...(titleKey === 'single' ? { configKey: LIVE_MATCH_KEY } : {})}
          >
            <Switch
              label={text.live}
              isOn={isOn}
              onChange={(next) => void props.model.dispatch('set', { isOn: next })}
            />
          </SettingsRow>
        </SettingsSection>
      </SettingsPane>
    );
  };
}

/** 点一下按钮视图就出错的卡。 */
export function FragileView(props: ToggleViewProps): ReactNode {
  const { isOn: isBroken } = useModelState(props.model);
  const text = useText(messages);
  if (isBroken) {
    throw new Error('示例设置卡的视图坏了');
  }
  return (
    <SettingsPane>
      <SettingsTitle title={text.fragile} />
      <SettingsList>
        <Button onClick={() => void props.model.dispatch('set', { isOn: true })}>
          {text.breakIt}
        </Button>
      </SettingsList>
    </SettingsPane>
  );
}

/** 一层：点一项，在右边打开它。 */
export function LevelView(props: ViewProps<ModelHandleOf<typeof levelModel>>): ReactNode {
  const { path } = useModelState(props.model);
  const text = useText(messages);
  const isOpenNext = useIsOpenNext();
  return (
    <SettingsPane>
      <SettingsTitle title={path.length === 0 ? text.nested : path.join('')} />
      <SettingsList>
        {LEVEL_ITEMS.map((item) => (
          <SettingsListItem
            key={item}
            title={item}
            isCurrent={isOpenNext(LEVEL_KIND, { path: [...path, item] })}
            onSelect={() => void props.model.dispatch('open', { item })}
          />
        ))}
      </SettingsList>
    </SettingsPane>
  );
}
