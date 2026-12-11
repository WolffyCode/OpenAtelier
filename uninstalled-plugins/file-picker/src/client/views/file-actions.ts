// 对目录里的项动手的那几件事（需求 0047）：右键菜单和快捷键都走这里，做完用一句提示告诉用户结果
import { formatMessage } from '@openatelier/sdk';
import type { PickerText } from '../../../i18n/messages.ts';
import type { BatchOutcome } from '../models/file-operations.ts';
import { formatCount } from './entry-text.ts';
import { failureText } from './operation-text.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';

/** 带个数的一句话：`{count}` 换成按当前语言写的个数。 */
type Counted = (message: string, count: number) => string;

interface ActionDeps extends PickerViewProps {
  readonly showToast: (message: string) => void;
  readonly text: PickerText;
  readonly counted: Counted;
  /**
   * 做完提示一句：做好了说 `done` 给的话（给 `undefined` 就不说），没做成说原因；重名时停下等用户答的不提示
   * （重名框自己就是提示）。
   */
  readonly report: (outcome: BatchOutcome, done: (count: number) => string | undefined) => void;
}

/**
 * 粘贴做完说什么：贴了几项就说几项。一项都没贴时，剪切的贴回它原来的目录说「它本来就在这个目录里」；
 * 是用户在重名框里点了停止（`isStopped`）就不说话，他自己知道没贴。
 */
export function pasteDoneText(
  count: number,
  context: { readonly isStopped: boolean; readonly text: PickerText; readonly counted: Counted },
): string | undefined {
  const { text } = context;
  if (count > 0) {
    return context.counted(text.pasted, count);
  }
  return context.isStopped ? undefined : text.pastedNothing;
}

/** 拷贝、剪切、粘贴、答重名怎么办、制作副本。 */
function transferActions(deps: ActionDeps) {
  const { model, text, counted, report } = deps;
  const pasted = (isStopped: boolean) => (count: number) =>
    pasteDoneText(count, { isStopped, text, counted });
  const remember = (paths: readonly string[], mode: 'copy' | 'cut'): void => {
    if (paths.length === 0) {
      return;
    }
    void model.dispatch('copyItems', { paths: [...paths], mode });
    deps.showToast(counted(mode === 'copy' ? text.copied : text.cutDone, paths.length));
  };
  return {
    copy: (paths: readonly string[]) => remember(paths, 'copy'),
    cut: (paths: readonly string[]) => remember(paths, 'cut'),
    paste: (shouldMove: boolean) => {
      void model
        .dispatch('paste', { shouldMove, copyWord: text.copyWord })
        .then((outcome) => report(outcome, pasted(false)));
    },
    resolveConflict: (choice: 'keepBoth' | 'replace' | 'stop') => {
      void model
        .dispatch('resolveConflict', { choice })
        .then((outcome) => report(outcome, pasted(choice === 'stop')));
    },
    duplicate: (paths: readonly string[]) => {
      void model
        .dispatch('duplicate', { paths: [...paths], copyWord: text.copyWord })
        .then((outcome) => report(outcome, (count) => counted(text.duplicated, count)));
    },
  };
}

/** 移到废纸篓、拷贝路径、在访达中显示。 */
function systemActions(deps: ActionDeps) {
  const { model, text, showToast, report } = deps;
  return {
    trash: (paths: readonly string[]) => {
      void model
        .dispatch('trash', { paths: [...paths] })
        .then((outcome) => report(outcome, () => text.trashed));
    },
    copyPath: (path: string | null | undefined) => {
      if (path === null || path === undefined) {
        return;
      }
      void model.dispatch('copyPath', { path }).then((outcome) => {
        // 系统不让写剪贴板（页面没焦点、没权限）：路径没拷上，照实告诉用户
        showToast(outcome.status === 'copied' ? text.pathCopied : text.pathCopyFailed);
      });
    },
    reveal: (path: string | null | undefined) => {
      if (path === null || path === undefined) {
        return;
      }
      void model.dispatch('reveal', { path }).then((outcome) => {
        if (outcome.status === 'failed') {
          showToast(failureText(outcome, text));
        }
      });
    },
  };
}

/**
 * 对目录里的项动手：拷贝、剪切、粘贴、制作副本、移到废纸篓、拷贝路径、在访达中显示。删东西只有移到废纸篓（需求 0071）。
 * 给的路径都是显示着的行；空的不做事。
 */
export function useFileActions(
  props: PickerViewProps & { readonly showToast: (message: string) => void },
) {
  const { showToast } = props;
  const { text, locale } = useTextContext();
  const deps: ActionDeps = {
    ...props,
    text,
    counted: (message, count) => formatMessage(message, { count: formatCount(count, locale) }),
    report: (outcome, done) => {
      const message = outcome.status === 'done' ? done(outcome.count) : undefined;
      if (message !== undefined) {
        showToast(message);
      }
      if (outcome.status === 'failed') {
        showToast(failureText(outcome, text));
      }
    },
  };
  return { ...transferActions(deps), ...systemActions(deps) };
}

/** {@link useFileActions} 给出来的那组动作。 */
export type FileActions = ReturnType<typeof useFileActions>;
