// 对目录里的项动手的那几件事（需求 0047）：右键菜单和快捷键都走这里，做完用一句提示告诉用户结果
import { formatMessage } from '@openatelier/sdk';
import { useState } from 'react';
import type { PickerText } from '../../../i18n/messages.ts';
import type { BatchOutcome } from '../models/file-operations.ts';
import { formatCount } from './entry-text.ts';
import { failureText } from './operation-text.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';

/** 等用户确认要不要立即删除的那几项。 */
export interface PendingRemoval {
  readonly paths: readonly string[];
  /** 只删一项时它的名字，写在确认框的标题里。 */
  readonly name: string | undefined;
}

interface ActionDeps extends PickerViewProps {
  readonly showToast: (message: string) => void;
  readonly text: PickerText;
  /** 带个数的一句话：`{count}` 换成按当前语言写的个数。 */
  readonly counted: (message: string, count: number) => string;
  /** 做完提示一句：做好了说 `done` 给的话，没做成说原因；重名时停下等用户答的不提示（重名框自己就是提示）。 */
  readonly report: (outcome: BatchOutcome, done: (count: number) => string) => void;
}

/** 拷贝、剪切、粘贴、答重名怎么办、制作副本。 */
function transferActions(deps: ActionDeps) {
  const { model, text, counted, report } = deps;
  const pasted = (count: number): string =>
    count === 0 ? text.pastedNothing : counted(text.pasted, count);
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
        .then((outcome) => report(outcome, pasted));
    },
    resolveConflict: (choice: 'keepBoth' | 'replace' | 'stop') => {
      void model.dispatch('resolveConflict', { choice }).then((outcome) => report(outcome, pasted));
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
      void navigator.clipboard.writeText(path).then(
        () => showToast(text.pathCopied),
        // 浏览器不让写剪贴板（页面没焦点、没权限）：路径没拷上，照实告诉用户
        () => showToast(text.pathCopyFailed),
      );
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

/** 立即删除：先记下要删哪几项、等用户在确认框里答，确认了才删。 */
function useRemoval(deps: ActionDeps) {
  const { model, state, text, report } = deps;
  const [removal, setRemoval] = useState<PendingRemoval | null>(null);
  return {
    removal,
    askRemove: (paths: readonly string[]) => {
      const [first] = paths;
      if (first === undefined) {
        return;
      }
      const row = state.rows.find((each) => each.entry.path === first);
      setRemoval({ paths, name: paths.length === 1 ? row?.entry.name : undefined });
    },
    cancelRemove: () => setRemoval(null),
    confirmRemove: () => {
      if (removal === null) {
        return;
      }
      setRemoval(null);
      void model
        .dispatch('remove', { paths: [...removal.paths] })
        .then((outcome) => report(outcome, () => text.removed));
    },
  };
}

/**
 * 对目录里的项动手：拷贝、剪切、粘贴、制作副本、移到废纸篓、立即删除（先确认）、拷贝路径、在访达中显示。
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
      if (outcome.status === 'done') {
        showToast(done(outcome.count));
      }
      if (outcome.status === 'failed') {
        showToast(failureText(outcome, text));
      }
    },
  };
  return { ...transferActions(deps), ...systemActions(deps), ...useRemoval(deps) };
}

/** {@link useFileActions} 给出来的那组动作。 */
export type FileActions = ReturnType<typeof useFileActions>;
