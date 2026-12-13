import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useText } from './i18n.tsx';
import { Icon } from './icons.tsx';
import styles from './number-stepper.module.css';
import { settingsPartMessages } from './settings-parts-text.ts';

const PLAIN_BUTTON = 'button';
const NUMERIC = 'numeric';
const MINUS_ICON = 'minus';
const PLUS_ICON = 'plus';
const STEP_ICON_SIZE = 12;
const DECIMAL = 10;
// 输了范围外的数：改成边界，框抖一下让人看见被改了
const SHAKE_FRAMES: Keyframe[] = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-3px)' },
  { transform: 'translateX(3px)' },
  { transform: 'translateX(0)' },
];
const SHAKE_MS = 300;
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowDown: -1 };

/** 「− 值 +」要的东西。 */
export interface NumberStepperProps {
  /** 给读屏的名字。 */
  readonly label: string;
  readonly value: number;
  /** 范围外的数改成最近的边界；加减到头时按钮灰掉也是按它算的。 */
  readonly clamp: (value: number) => number;
  /** 写在框右边的单位，比如 `px`。 */
  readonly unit?: string | undefined;
  readonly onChange: (value: number) => void;
}

/** 加一号、减一号；到了范围的头（再按也不变）就灰掉。 */
function StepButton(props: {
  readonly label: string;
  readonly icon: string;
  readonly next: number;
  readonly current: number;
  readonly onStep: (next: number) => void;
}): ReactNode {
  return (
    <button
      type={PLAIN_BUTTON}
      aria-label={props.label}
      disabled={props.next === props.current}
      onClick={() => props.onStep(props.next)}
    >
      <Icon name={props.icon} size={STEP_ICON_SIZE} />
    </button>
  );
}

/** 框里敲着的数：存进去、撤回、改一号都在这里；范围外的数改成边界时框抖一下。 */
function useTypedValue(props: NumberStepperProps, stepperRef: RefObject<HTMLElement | null>) {
  const { value, clamp, onChange } = props;
  const [typed, setTyped] = useState<string | null>(null);
  const change = (next: number): void => {
    setTyped(null);
    if (next !== value) {
      onChange(next);
    }
  };
  const commit = (): void => {
    const parsed = typed === null ? Number.NaN : Number.parseInt(typed, DECIMAL);
    if (!Number.isFinite(parsed)) {
      setTyped(null);
      return;
    }
    if (clamp(parsed) !== parsed) {
      stepperRef.current?.animate(SHAKE_FRAMES, { duration: SHAKE_MS });
    }
    change(clamp(parsed));
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const step = ARROW_STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      change(clamp(value + step));
    } else if (event.key === 'Enter') {
      commit();
      // 存完全选上：接着敲就是换一个数，不是接在后面
      event.currentTarget.select();
    } else if (event.key === 'Escape' && typed !== null) {
      event.preventDefault();
      setTyped(null);
    }
  };
  return { shown: typed ?? String(value), setTyped, change, commit, handleKeyDown };
}

/**
 * 「− 值 +」加单位（需求 0104 的字号框，0287 挪进 ui）：点加减或者在数上按 ↑↓ 改一，能直接输数，回车或离开时存，Esc 撤回。
 * 输了范围外的数改成最近的边界并抖一下，不是数就回到原来的值。
 */
export function NumberStepper(props: NumberStepperProps): ReactNode {
  const { value, clamp } = props;
  const stepperRef = useRef<HTMLSpanElement>(null);
  const typed = useTypedValue(props, stepperRef);
  const text = useText(settingsPartMessages);
  return (
    <>
      <span ref={stepperRef} className={styles.stepper}>
        <StepButton
          label={text.smaller}
          icon={MINUS_ICON}
          next={clamp(value - 1)}
          current={value}
          onStep={typed.change}
        />
        <input
          aria-label={props.label}
          inputMode={NUMERIC}
          value={typed.shown}
          onChange={(event) => typed.setTyped(event.currentTarget.value)}
          onKeyDown={typed.handleKeyDown}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={typed.commit}
        />
        <StepButton
          label={text.larger}
          icon={PLUS_ICON}
          next={clamp(value + 1)}
          current={value}
          onStep={typed.change}
        />
      </span>
      {props.unit === undefined ? null : <span className={styles.unit}>{props.unit}</span>}
    </>
  );
}
