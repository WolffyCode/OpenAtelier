import { Icon } from '@openatelier/ui';
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import styles from './appearance-view.module.css';

const PLAIN_BUTTON = 'button';
const NUMERIC = 'numeric';
const MINUS_ICON = 'minus';
const PLUS_ICON = 'plus';
const STEP_ICON_SIZE = 12;
const DECIMAL = 10;
const PIXELS = 'px';
// 输了范围外的数：改成边界，框抖一下让人看见被改了
const SHAKE_FRAMES: Keyframe[] = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-3px)' },
  { transform: 'translateX(3px)' },
  { transform: 'translateX(0)' },
];
const SHAKE_MS = 300;
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowDown: -1 };

/** 字号的「− 数 +」要的东西。 */
export interface FontSizeStepperProps {
  readonly label: string;
  readonly value: number;
  /** 范围外的数改成最近的边界；加减到头时按钮灰掉也是按它算的。 */
  readonly clamp: (size: number) => number;
  readonly texts: { readonly smaller: string; readonly larger: string };
  readonly onChange: (size: number) => void;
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
function useTypedSize(props: FontSizeStepperProps, stepperRef: RefObject<HTMLElement | null>) {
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
 * 字号的「− 数 +」（需求 0104）：点加减或者在数上按 ↑↓ 改一号，能直接输数，回车或离开时存，Esc 撤回。
 * 输了范围外的数改成最近的边界并抖一下，不是数就回到原来的值。
 */
export function FontSizeStepper(props: FontSizeStepperProps): ReactNode {
  const { value, clamp } = props;
  const stepperRef = useRef<HTMLSpanElement>(null);
  const size = useTypedSize(props, stepperRef);
  return (
    <>
      <span ref={stepperRef} className={styles.stepper}>
        <StepButton
          label={props.texts.smaller}
          icon={MINUS_ICON}
          next={clamp(value - 1)}
          current={value}
          onStep={size.change}
        />
        <input
          aria-label={props.label}
          inputMode={NUMERIC}
          value={size.shown}
          onChange={(event) => size.setTyped(event.currentTarget.value)}
          onKeyDown={size.handleKeyDown}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={size.commit}
        />
        <StepButton
          label={props.texts.larger}
          icon={PLUS_ICON}
          next={clamp(value + 1)}
          current={value}
          onStep={size.change}
        />
      </span>
      <span className={styles.unit}>{PIXELS}</span>
    </>
  );
}
