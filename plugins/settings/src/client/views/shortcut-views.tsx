import { formatMessage, type ModelHandleOf, type ShortcutGroup } from '@openatelier/sdk';
import {
  KeyCap,
  SettingsList,
  SettingsListItem,
  SettingsPane,
  SettingsRow,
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
import { revealCountOf } from '../models/revealed-row.ts';
import {
  keyLabelsOf,
  SHORTCUT_GROUP_KIND,
  type shortcutGroupModel,
  type shortcutOwnersModel,
} from '../models/shortcuts.ts';

/** 左边的列表：外壳、各个组件和弹层。 */
export function ShortcutOwnersView(
  props: ViewProps<ModelHandleOf<typeof shortcutOwnersModel>>,
): ReactNode {
  const { groups } = useModelState(props.model);
  const text = useText(messages);
  const display = useDisplayText();
  const isOpenNext = useIsOpenNext();
  return (
    <SettingsPane>
      <SettingsTitle title={text.shortcuts} />
      <SettingsList>
        {groups.map(({ owner, title }) => (
          <SettingsListItem
            key={owner}
            title={display(title)}
            isCurrent={isOpenNext(SHORTCUT_GROUP_KIND, { owner })}
            onSelect={() => void props.model.dispatch('open', { owner })}
          />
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

/** 这一处的快捷键什么时候有效，写在标题右边。 */
function useWhenActive(group: ShortcutGroup): string {
  const text = useText(messages);
  const name = useDisplayText()(group.title);
  const sentences = {
    shell: text.activeEverywhere,
    component: formatMessage(text.activeWhenFocused, { name }),
    overlay: formatMessage(text.activeWhenOpen, { name }),
  };
  return sentences[group.source];
}

function ShortcutRows(props: {
  readonly group: ShortcutGroup;
  readonly revealCountOfRow: (shortcutId: string) => number;
}): ReactNode {
  const { group } = props;
  const display = useDisplayText();
  const keyboard = useKeyboardSettings();
  return (
    <>
      <SettingsTitle title={display(group.title)} aside={useWhenActive(group)} />
      <SettingsSection>
        {group.shortcuts.map((shortcut) => (
          <SettingsRow
            key={shortcut.id}
            title={display(shortcut.title)}
            revealCount={props.revealCountOfRow(shortcut.id)}
          >
            <KeyLabels labels={keyLabelsOf(shortcut, keyboard)} />
          </SettingsRow>
        ))}
      </SettingsSection>
    </>
  );
}

/** 一处的全部快捷键和生效的键。 */
export function ShortcutGroupView(
  props: ViewProps<ModelHandleOf<typeof shortcutGroupModel>>,
): ReactNode {
  const { group, revealed } = useModelState(props.model);
  const text = useText(messages);
  return (
    <SettingsPane>
      {group === null ? (
        <SettingsTitle title={text.shortcuts} aside={text.groupGone} />
      ) : (
        <ShortcutRows group={group} revealCountOfRow={(id) => revealCountOf(revealed, id)} />
      )}
    </SettingsPane>
  );
}
