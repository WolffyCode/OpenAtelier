import { PopupMenu, type PopupMenuEntry } from '@openatelier/ui';
import { useState, type MouseEvent, type ReactNode } from 'react';

const PLAIN_BUTTON = 'button';
const MENU_GAP = 4;

/** 开着的菜单：哪个按钮开的、摆在哪。 */
interface OpenMenu {
  readonly opener: HTMLElement;
  readonly anchor: { readonly x: number; readonly y: number };
}

/**
 * 点了往下弹一个菜单的按钮（「添加 ▾」「安装 ▾」，需求 0271）：再点一下关上，选了一项关上再做。点它不当成点了外面的卡片。
 * 菜单画在浏览器的顶层，按按钮的左下角摆。
 */
export function MenuButton(props: {
  /** 按钮的读屏名。 */
  readonly label: string;
  /** 菜单的读屏名。 */
  readonly menuLabel: string;
  readonly className: string | undefined;
  /** 悬停提示；不给就没有。 */
  readonly title?: string | undefined;
  /** 它对着的那一页正开着（设置左栏主机那组的组名，需求 0303）。 */
  readonly isCurrent?: boolean | undefined;
  readonly entries: readonly PopupMenuEntry[];
  readonly onChoose: (id: string) => void;
  readonly children: ReactNode;
}): ReactNode {
  const { onChoose } = props;
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const toggle = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    const opener = event.currentTarget;
    const box = opener.getBoundingClientRect();
    setOpen((shown) =>
      shown === null ? { opener, anchor: { x: box.left, y: box.bottom + MENU_GAP } } : null,
    );
  };
  const close = (): void => {
    open?.opener.focus({ preventScroll: true });
    setOpen(null);
  };
  return (
    <>
      <button
        type={PLAIN_BUTTON}
        className={props.className}
        aria-label={props.label}
        title={props.title}
        aria-current={props.isCurrent === true ? 'page' : undefined}
        aria-haspopup
        aria-expanded={open !== null}
        onClick={toggle}
      >
        {props.children}
      </button>
      {open === null ? null : (
        <PopupMenu
          label={props.menuLabel}
          entries={props.entries}
          anchor={open.anchor}
          opener={open.opener}
          onChoose={(id) => {
            close();
            onChoose(id);
          }}
          onClose={close}
        />
      )}
    </>
  );
}
