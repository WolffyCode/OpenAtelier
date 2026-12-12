import type { AppUpdateSignal } from '@openatelier/client-core';
import {
  Icon,
  type IconVariant,
  joinClassNames,
  MOTION_EASING,
  type PopoverPresence,
  prefersReducedMotion,
  usePopoverPresence,
  useText,
} from '@openatelier/ui';
import { useEffect, useLayoutEffect, type ReactNode, type RefObject } from 'react';
import { updateMessages } from '../app-update/update-text.ts';
import styles from './island.module.css';

// 浮在画布上的外壳用完整版甲图标（图标规范第 3 节）
const SHELL_ICON: IconVariant = 'full';

const PLAIN_BUTTON = 'button';
const UPDATE_ICON = 'download';
const ICON_SIZE = 14;
// 出现、消失（设计第 9.1 节）：从 60% 放到原大、淡入；消失倒着播、快一点。只动 transform 和 opacity，
// 浮岛宽度直接变到新宽度（动画只许动这两样）
const ENTER_FROM_SCALE = 0.6;
const ENTER_MS = 160;
const LEAVE_MS = 120;

function playPresence(element: HTMLElement, isEntering: boolean): Animation {
  // 开了「减少动态效果」只淡入淡出，关键帧里一点 transform 都不带
  const isReduced = prefersReducedMotion();
  const hidden: Keyframe = isReduced
    ? { opacity: 0 }
    : { opacity: 0, transform: `scale(${String(ENTER_FROM_SCALE)})` };
  const shown: Keyframe = isReduced ? { opacity: 1 } : { opacity: 1, transform: 'none' };
  return element.animate(isEntering ? [hidden, shown] : [shown, hidden], {
    duration: isEntering ? ENTER_MS : LEAVE_MS,
    easing: MOTION_EASING,
    fill: isEntering ? 'none' : 'forwards',
  });
}

function UpdateButtonView(props: {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly signal: AppUpdateSignal;
  readonly presence: PopoverPresence;
  readonly isPanelOpen: boolean;
  readonly isPreparing: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const { buttonRef } = props;
  const { isClosing, onExited } = props.presence;
  const text = useText(updateMessages);
  useLayoutEffect(() => {
    const element = buttonRef.current;
    if (element !== null) {
      playPresence(element, true);
    }
  }, [buttonRef]);
  useEffect(() => {
    const element = buttonRef.current;
    if (!isClosing || element === null) {
      return undefined;
    }
    const animation = playPresence(element, false);
    animation.addEventListener('finish', onExited);
    return () => animation.removeEventListener('finish', onExited);
  }, [buttonRef, isClosing, onExited]);
  return (
    <button
      ref={buttonRef}
      type={PLAIN_BUTTON}
      className={joinClassNames(styles.item, styles.updateButton)}
      aria-label={text.updatePanelLabel}
      aria-expanded={props.isPanelOpen}
      title={text.updatePanelLabel}
      inert={isClosing}
      disabled={props.isPreparing}
      aria-busy={props.isPreparing}
      data-island-update
      onClick={props.onToggle}
    >
      <Icon name={UPDATE_ICON} size={ICON_SIZE} variant={SHELL_ICON} />
      <span className={styles.itemLabel}>
        {props.isPreparing ? text.updatePreparing : text.updateButton}
      </span>
      {props.signal === 'none' ? null : (
        <span className={styles.hintDot} data-update-signal={props.signal} />
      )}
    </button>
  );
}

/**
 * 浮岛上的「更新」按钮（需求 0227，设计第 9.1 节）：平时不出现；有新版本、在下、下好了、出错、被撤回、刚换过包、
 * 位置不对时出现，右上角一个小圆点（主题色或警告色）；更新面板开着时也一直在（面板从它弹出来）。点它开关更新面板。
 * 缩回去的半路又该出现，换一个新元素重新长出来。
 */
export function IslandUpdateButton(props: {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly signal: AppUpdateSignal;
  readonly isShown: boolean;
  readonly isPanelOpen: boolean;
  readonly isPreparing: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const presence = usePopoverPresence(props.isShown);
  if (!presence.isMounted) {
    return null;
  }
  return (
    <UpdateButtonView
      key={presence.generation}
      buttonRef={props.buttonRef}
      signal={props.signal}
      presence={presence}
      isPanelOpen={props.isPanelOpen}
      isPreparing={props.isPreparing}
      onToggle={props.onToggle}
    />
  );
}
