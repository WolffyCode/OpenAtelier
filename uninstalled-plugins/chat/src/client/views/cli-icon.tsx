import { Icon } from '@openatelier/ui';
import type { ReactNode } from 'react';

const VIEW_BOX = '0 0 24 24';
const ROUND = 'round';
const NO_FILL = 'none';
const OTHER_CLI = 'bot';

interface CliMark {
  readonly paths: readonly string[];
  readonly color: string;
  readonly width: number;
}

const MARKS: Readonly<Record<string, CliMark>> = {
  claude: {
    paths: ['M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4'],
    color: '#d97757', // style-tokens: Claude 的品牌色，不跟主题变
    width: 2.6,
  },
  codex: {
    paths: ['M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z', 'm9 9.5 2.6 2.5L9 14.5M13 15h2.6'],
    color: 'var(--oa-fg)',
    width: 2,
  },
};

/** 一个 CLI 的标志；没有专门画过的用通用的机器人图标。 */
export function CliIcon(props: { readonly cli: string; readonly size: number }): ReactNode {
  const mark = MARKS[props.cli];
  if (mark === undefined) {
    return <Icon name={OTHER_CLI} size={props.size} />;
  }
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox={VIEW_BOX}
      fill={NO_FILL}
      // 标志的颜色是线条色，放进 style 的 stroke：SVG 的属性里不认 var()；不动 color，字色还是外面的
      style={{ stroke: mark.color }}
      strokeWidth={mark.width}
      strokeLinecap={ROUND}
      strokeLinejoin={ROUND}
      aria-hidden
    >
      {mark.paths.map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}
