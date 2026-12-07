import {
  isChannelAheadOf,
  isFullVersion,
  parseVersion,
  type ReleaseChannel,
} from '@openatelier/sdk';
import type { ReactNode } from 'react';
import { joinClassNames } from './controls.tsx';
import styles from './version-tag.module.css';

/** {@link versionTagOf} 拆出来的：三段号、小标上的字、通道、是不是比软件的通道更前。 */
interface VersionTagParts {
  readonly number: string;
  /** 小标上的字：通道，同一通道里出过几次的带上序号（`alpha.3`）。 */
  readonly label: string;
  readonly channel: ReleaseChannel;
  readonly isAhead: boolean;
}

/**
 * 把一个完整版本号拆成版本小标要画的东西；`appChannel` 是软件自己的通道，插件的通道比它更前（beta 软件上的 alpha
 * 插件）才算更前，更稳的不算。不是完整版本号的（host 报来的写法不一定合规、清单读不出时是空串）返回 `null`。
 */
export function versionTagOf(version: string, appChannel: ReleaseChannel): VersionTagParts | null {
  if (!isFullVersion(version)) {
    return null;
  }
  const { major, minor, patch, channel, sequence } = parseVersion(version);
  return {
    number: [major, minor, patch].join('.'),
    label: sequence === null ? channel : `${channel}.${String(sequence)}`,
    channel,
    isAhead: isChannelAheadOf(channel, appChannel),
  };
}

/**
 * 版本号加通道小标：写三段号，通道用小标（alpha 橙、beta 蓝、release 灰），同一通道里的序号写在小标里；比软件的通道更前的
 * 小标描边突出。不是完整版本号的原样写出，空串什么都不画。
 */
export function VersionTag(props: {
  readonly version: string;
  readonly appChannel: ReleaseChannel;
}): ReactNode {
  const { version, appChannel } = props;
  const parts = versionTagOf(version, appChannel);
  if (parts === null) {
    return version === '' ? null : <span className={styles.number}>{version}</span>;
  }
  const badgeClassName = joinClassNames(
    styles.badge,
    styles[parts.channel],
    parts.isAhead && styles.ahead,
  );
  return (
    <span className={styles.tag}>
      <span className={styles.number}>{parts.number}</span>
      <span className={badgeClassName}>{parts.label}</span>
    </span>
  );
}
