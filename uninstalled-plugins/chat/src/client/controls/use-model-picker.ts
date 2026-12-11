import type { ComposerControlViewProps } from '@openatelier/ui';
import { useState } from 'react';
import type { ModelColumn } from '../models/model-path.ts';
import {
  afterColumnMove,
  afterKey,
  afterPick,
  browseOf,
  type ModelPickerStep,
  type OpenModelPicker,
} from '../models/model-picker-state.ts';

/** 选模型弹层的开关和操作；规则在 models/model-picker-state。还没有选择时打不开。 */
export function useModelPicker(props: ComposerControlViewProps) {
  const { choice, actions } = props;
  const [open, setOpen] = useState<OpenModelPicker | null>(null);
  const context = {
    used: choice,
    providers: props.providers ?? [],
    recall: { provider: props.recallChoice, cli: props.recallCli },
  };
  const take = (step: ModelPickerStep) => {
    setOpen(step.open);
    if (step.committed !== null) {
      actions.setChoice(step.committed);
    }
  };
  return {
    open,
    browse: open === null ? null : browseOf(open, context),
    close: () => setOpen(null),
    /** 点了按钮上的一段：关着就打开停在那一栏，开着就换栏，点的是现在这一栏就关掉。 */
    toggle: (column: ModelColumn, isSingle: boolean) => {
      const isClosing = open?.column === column || choice === null;
      setOpen(isClosing ? null : { path: choice, query: '', ...open, column, isSingle });
    },
    pick: (column: ModelColumn, id: string) => {
      if (open !== null) {
        take(afterPick(open, { column, id }, context));
      }
    },
    /** 弹层里按了键；处理了返回真。 */
    press: (key: string): boolean => {
      const step = open === null ? null : afterKey(open, key, context);
      if (step !== null) {
        take(step);
      }
      return step !== null;
    },
    back: () => setOpen(open === null ? null : afterColumnMove(open, -1, context)),
    search: (query: string) => setOpen((last) => (last === null ? null : { ...last, query })),
  };
}
