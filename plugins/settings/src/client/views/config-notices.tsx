import { formatMessage, type ConfigProblem } from '@openatelier/sdk';
import { SettingsNotice, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { SaveFailure } from '../models/saving.ts';
import styles from './settings-views.module.css';

const UNKNOWN_PLACE = '?';
const ITEM_SEPARATOR = '.';

function useProblemText(): (problem: ConfigProblem) => string {
  const text = useText(messages);
  const templates: Readonly<Record<ConfigProblem['kind'], string>> = {
    syntax: text.problemSyntax,
    invalid: text.problemInvalid,
    'newer-version': text.problemNewer,
    unreadable: text.problemUnreadable,
  };
  return ({ kind, path, position }) =>
    formatMessage(templates[kind], {
      line: position?.line ?? UNKNOWN_PLACE,
      column: position?.column ?? UNKNOWN_PLACE,
      item: path.at(-1) ?? path.join(ITEM_SEPARATOR),
    });
}

/** 配置文件里写错的地方（手改出来的），放在页签顶上：哪个文件、第几行、现在按什么算。没有就不画。 */
export function ConfigProblems(props: { readonly problems: readonly ConfigProblem[] }): ReactNode {
  const problemText = useProblemText();
  const [first] = props.problems;
  if (first === undefined) {
    return null;
  }
  const lines = props.problems.map((problem) => problemText(problem));
  return (
    <SettingsNotice
      text={
        <>
          <code className={styles.file}>{first.file}</code>
          {lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </>
      }
    />
  );
}

/** 最近一次没改成的原因；改成了就不画。 */
export function SaveFailureNotice(props: { readonly failure: SaveFailure | null }): ReactNode {
  const text = useText(messages);
  const sentences: Readonly<Record<SaveFailure, string>> = {
    offline: text.failedOffline,
    file: text.failedFile,
    unknown: text.failedUnknown,
  };
  return props.failure === null ? null : <SettingsNotice text={sentences[props.failure]} />;
}
