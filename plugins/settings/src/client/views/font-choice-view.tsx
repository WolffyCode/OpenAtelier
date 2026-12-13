import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  Button,
  Icon,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  TextInput,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import type { FontNameItem } from '../models/appearance.ts';
import type { createFontChoiceModel } from '../models/fonts.ts';
import styles from './appearance-view.module.css';
import { SaveFailureNotice } from './config-notices.tsx';
import {
  CODE_FONT_CANDIDATES,
  UI_FONT_CANDIDATES,
  type FontCandidate,
  type FontPlace,
} from './font-choices.ts';
import { fontStyleOf } from './fonts-view.tsx';

type ChoiceHandle = ModelHandleOf<ReturnType<typeof createFontChoiceModel>>;

const PLAIN_BUTTON = 'button';
const RADIO_ROLE = 'radio';
const CHECK_ICON = 'check';
const CHECK_ICON_SIZE = 14;
const DEFAULT_FONT = '';
const ENTER = 'Enter';
const CANDIDATES: Readonly<Record<FontNameItem, readonly FontCandidate[]>> = {
  uiFont: UI_FONT_CANDIDATES,
  codeFont: CODE_FONT_CANDIDATES,
};

function usePlaceText(): (place: FontPlace) => string {
  const text = useText(messages);
  const sentences: Readonly<Record<FontPlace, string>> = {
    mac: text.fontOnMac,
    windows: text.fontOnWindows,
    windows11: text.fontOnWindows11,
    both: text.fontOnBoth,
  };
  return (place) => sentences[place];
}

/** 一个候选：用它自己的字写名字，选着的右边打勾；点了马上用，留在这一层。 */
function ChoiceRow(props: {
  readonly item: FontNameItem;
  readonly font: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly chosen: string;
  readonly onChoose: (font: string) => void;
}): ReactNode {
  const isChosen = props.font === props.chosen;
  return (
    <button
      type={PLAIN_BUTTON}
      role={RADIO_ROLE}
      aria-checked={isChosen}
      className={styles.choice}
      data-font-choice={props.font}
      onClick={() => props.onChoose(props.font)}
    >
      <span className={styles.choiceText}>
        <span style={fontStyleOf(props.item, props.font)}>{props.label}</span>
        {props.hint === undefined ? null : <span className={styles.choiceHint}>{props.hint}</span>}
      </span>
      {isChosen ? <Icon name={CHECK_ICON} size={CHECK_ICON_SIZE} /> : null}
    </button>
  );
}

/** 「自定义」：直接写字体名，「用这一串」才存；现在用的是自己写的，说明里写出来。 */
function CustomFont(props: {
  readonly font: string;
  readonly isCustom: boolean;
  readonly onUse: (font: string) => void;
}): ReactNode {
  const text = useText(messages);
  const [typed, setTyped] = useState(props.isCustom ? props.font : DEFAULT_FONT);
  const description = props.isCustom
    ? formatMessage(text.fontCustomNow, { font: props.font })
    : text.fontCustomDescription;
  return (
    <SettingsSection title={text.fontCustom} note={text.fontChoicesNote}>
      <SettingsRow title={text.fontCustom} description={description}>
        <TextInput
          aria-label={text.fontCustomPlaceholder}
          placeholder={text.fontCustomPlaceholder}
          value={typed}
          onChange={(event) => setTyped(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === ENTER) {
              props.onUse(typed);
            }
          }}
        />
        <Button disabled={typed.trim() === DEFAULT_FONT} onClick={() => props.onUse(typed)}>
          {text.fontCustomUse}
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * 挑字体那一层（设置稿第 4.2.2 节，不进左栏的树）：「默认」一节、按「通常在哪儿有」分节的候选、「自定义」。选了马上生效、
 * 打勾、留在这一层；点目录条上的「字体」回去。
 */
export function FontChoiceView(props: ViewProps<ChoiceHandle>): ReactNode {
  const { model } = props;
  const { item, font, failure } = useModelState(model);
  const text = useText(messages);
  const placeText = usePlaceText();
  const candidates = CANDIDATES[item];
  const places = [...new Set(candidates.map(({ place }) => place))];
  const isCustom = font !== DEFAULT_FONT && !candidates.some(({ value }) => value === font);
  const choose = (next: string): void => void model.dispatch('setFont', { font: next });
  const defaults = {
    uiFont: { label: text.uiFontDefault, hint: text.uiFontDefaultHint },
    codeFont: { label: text.codeFontDefault, hint: text.codeFontDefaultHint },
  };
  return (
    <SettingsPane>
      <SaveFailureNotice failure={failure} />
      <SettingsSection title={text.fontDefaultSection}>
        <ChoiceRow
          item={item}
          font={DEFAULT_FONT}
          {...defaults[item]}
          chosen={font}
          onChoose={choose}
        />
      </SettingsSection>
      {places.map((place) => (
        <SettingsSection key={place} title={placeText(place)}>
          {candidates
            .filter((candidate) => candidate.place === place)
            .map((candidate) => (
              <ChoiceRow
                key={candidate.value}
                item={item}
                font={candidate.value}
                label={candidate.label}
                chosen={font}
                onChoose={choose}
              />
            ))}
        </SettingsSection>
      ))}
      <CustomFont key={font} font={font} isCustom={isCustom} onUse={choose} />
    </SettingsPane>
  );
}
