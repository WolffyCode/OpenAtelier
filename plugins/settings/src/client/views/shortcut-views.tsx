import { formatMessage, type ModelHandleOf, type ShortcutGroup } from '@openatelier/sdk';
import {
  ChangedDot,
  KeyCap,
  SettingsLinkRow,
  SettingsList,
  SettingsListItem,
  SettingsPane,
  SettingsSection,
  SettingsTitle,
  useDisplayText,
  useIsOpenNext,
  useKeyboardSettings,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { SHORTCUT_EDIT_KIND } from '../models/shortcut-edit.ts';
import { isChanged } from '../models/shortcut-rules.ts';
import {
  keyLabelsOf,
  SHORTCUT_GROUP_KIND,
  type shortcutGroupModel,
  type shortcutOwnersModel,
} from '../models/shortcuts.ts';
import { ConfigProblems } from './config-notices.tsx';

/** 左边的列表：外壳、各个组件和弹层；里面有改过的就有蓝点。 */
export function ShortcutOwnersView(
  props: ViewProps<ModelHandleOf<typeof shortcutOwnersModel>>,
): ReactNode {
  const { groups } = useModelState(props.model);
  const text = useText(messages);
  const display = useDisplayText();
  const isOpenNext = useIsOpenNext();
  const keyboard = useKeyboardSettings();
  return (
    <SettingsPane>
      <SettingsTitle title={text.shortcuts} />
      <SettingsList>
        {groups.map(({ owner, title, shortcuts }) => (
          <SettingsListItem
            key={owner}
            title={display(title)}
            isCurrent={isOpenNext(SHORTCUT_GROUP_KIND, { owner })}
            onSelect={() => void props.model.dispatch('open', { owner })}
          >
            {shortcuts.some((shortcut) => isChanged(shortcut, keyboard)) ? (
              <ChangedDot label={text.changed} />
            ) : null}
          </SettingsListItem>
        ))}
      </SettingsList>
    </SettingsPane>
  );
}

function KeyLabels(props: { readonly labels: readonly string[] }): ReactNode {
  const text = useText(messages);
  if (props.labels.length === 0) {
    return text.unused;
  }
  return props.labels.map((label) => <KeyCap key={label}>{label}</KeyCap>);
}

/** 这一处的快捷键什么时候有效的一句话。 */
export function useWhenActive(): (group: ShortcutGroup) => string {
  const text = useText(messages);
  const display = useDisplayText();
  return ({ source, title }) => {
    const name = display(title);
    const sentences = {
      shell: text.activeEverywhere,
      component: formatMessage(text.activeWhenFocused, { name }),
      overlay: formatMessage(text.activeWhenOpen, { name }),
    };
    return sentences[source];
  };
}

function ShortcutRows(props: {
  readonly group: ShortcutGroup;
  readonly onEdit: (id: string) => void;
}): ReactNode {
  const text = useText(messages);
  const display = useDisplayText();
  const isOpenNext = useIsOpenNext();
  const keyboard = useKeyboardSettings();
  return (
    <SettingsSection>
      {props.group.shortcuts.map((shortcut) => (
        <SettingsLinkRow
          key={shortcut.id}
          title={display(shortcut.title)}
          isCurrent={isOpenNext(SHORTCUT_EDIT_KIND, { id: shortcut.id })}
          onSelect={() => props.onEdit(shortcut.id)}
        >
          {isChanged(shortcut, keyboard) ? <ChangedDot label={text.changed} /> : null}
          <KeyLabels labels={keyLabelsOf(shortcut, keyboard)} />
        </SettingsLinkRow>
      ))}
    </SettingsSection>
  );
}

/** 一处的全部快捷键和生效的键，点一条在右边改。 */
export function ShortcutGroupView(
  props: ViewProps<ModelHandleOf<typeof shortcutGroupModel>>,
): ReactNode {
  const { group, problems } = useModelState(props.model);
  const text = useText(messages);
  const display = useDisplayText();
  const whenActive = useWhenActive();
  if (group === null) {
    return (
      <SettingsPane>
        <SettingsTitle title={text.shortcuts} aside={text.groupGone} />
      </SettingsPane>
    );
  }
  return (
    <SettingsPane>
      <SettingsTitle title={display(group.title)} aside={whenActive(group)} />
      <ConfigProblems problems={problems} />
      <ShortcutRows group={group} onEdit={(id) => void props.model.dispatch('edit', { id })} />
    </SettingsPane>
  );
}
