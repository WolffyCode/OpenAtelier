import { Button, Icon, TextInput, useText, type ButtonVariant } from '@openatelier/ui';
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useDismiss } from '../overlay/use-dismiss.ts';
import type { IslandEdge } from '../island/island-geometry.ts';
import type { PlacePopover } from '../island/place-from-island.ts';
import { usePlacedFromIsland } from '../island/use-island-popover.ts';
import type { CanvasLook } from './canvas-actions.ts';
import styles from './canvas-editor.module.css';
import { CANVAS_ICONS } from './canvas-icons.ts';

/** {@link CanvasEditor} 的参数。 */
export interface CanvasEditorProps {
  readonly title: string;
  /** 打开时预填的名字和图标；新建时名字是空的。 */
  readonly initial: CanvasLook;
  /** 名字留空时用的名字，也是名字框的占位文字。 */
  readonly fallbackName: string;
  /** 量好面板多大以后，它的左上角放在哪（从浮岛往画布里面弹，需求 0196）。 */
  readonly place: PlacePopover;
  /** 浮岛贴着的那条边：面板从那一侧长出来。 */
  readonly edge: IslandEdge;
  readonly onSave: (look: CanvasLook) => void;
  readonly onClose: () => void;
}

const DIALOG_ROLE = 'dialog';
const RADIO_GROUP_ROLE = 'radiogroup';
const RADIO_ROLE = 'radio';
const PLAIN_BUTTON = 'button';
const SUBMIT_BUTTON = 'submit';
const PRIMARY_VARIANT: ButtonVariant = 'primary';
const AUTOCOMPLETE_OFF = 'off';
const HEADER_ICON_SIZE = 14;
const CHOICE_ICON_SIZE = 18;

function IconChoices(props: {
  readonly label: string;
  readonly chosen: string;
  readonly onChoose: (icon: string) => void;
}): ReactNode {
  const labelId = useId();
  return (
    <>
      <div id={labelId} className={styles.section}>
        {props.label}
      </div>
      <div role={RADIO_GROUP_ROLE} aria-labelledby={labelId} className={styles.icons}>
        {CANVAS_ICONS.map((icon) => (
          <button
            key={icon}
            type={PLAIN_BUTTON}
            role={RADIO_ROLE}
            aria-checked={icon === props.chosen}
            aria-label={icon}
            className={styles.iconChoice}
            onClick={() => props.onChoose(icon)}
          >
            <Icon name={icon} size={CHOICE_ICON_SIZE} />
          </button>
        ))}
      </div>
    </>
  );
}

/** 新建画布、改画布名字和图标共用的小面板：回车确定，Esc 或点面板外面取消。 */
export function CanvasEditor(props: CanvasEditorProps): ReactNode {
  const { onClose } = props;
  const text = useText(messages);
  const nameId = useId();
  const panelRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(props.initial.name);
  const [icon, setIcon] = useState(props.initial.icon);
  const position = usePlacedFromIsland(panelRef, props);
  useDismiss(panelRef, onClose);
  // 只在打开时聚焦、全选一次：之后每打一个字都会重画，再选就把刚打的字全选上了
  useLayoutEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
    nameRef.current?.select();
  }, []);
  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmedName = name.trim();
    props.onSave({ name: trimmedName === '' ? props.fallbackName : trimmedName, icon });
  };
  return (
    <form
      ref={panelRef}
      role={DIALOG_ROLE}
      aria-label={props.title}
      className={styles.editor}
      style={position}
      onSubmit={handleSubmit}
    >
      <div className={styles.header}>
        <Icon name={icon} size={HEADER_ICON_SIZE} />
        <span className={styles.title}>{props.title}</span>
      </div>
      <div className={styles.nameRow}>
        <label htmlFor={nameId}>{text.canvasName}</label>
        <TextInput
          ref={nameRef}
          id={nameId}
          className={styles.nameInput}
          value={name}
          placeholder={props.fallbackName}
          autoComplete={AUTOCOMPLETE_OFF}
          spellCheck={false}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <IconChoices label={text.canvasIcon} chosen={icon} onChoose={setIcon} />
      <div className={styles.footer}>
        <Button onClick={onClose}>{text.cancel}</Button>
        <Button type={SUBMIT_BUTTON} variant={PRIMARY_VARIANT}>
          {text.confirm}
        </Button>
      </div>
    </form>
  );
}
