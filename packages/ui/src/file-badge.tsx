import type { ReactNode } from 'react';
import { joinClassNames } from './controls.tsx';
import styles from './file-badge.module.css';
import { languageOfPath } from './highlight.ts';

interface BadgeLook {
  readonly label: string;
  readonly tone: 'blue' | 'yellow' | 'purple' | 'gray' | 'green' | 'red';
}

const SCRIPT = { label: 'JS', tone: 'yellow' } as const;
const TYPED = { label: 'TS', tone: 'blue' } as const;
const STYLE = { label: 'CS', tone: 'purple' } as const;
const DATA = { label: '{}', tone: 'yellow' } as const;
const PROSE = { label: 'MD', tone: 'gray' } as const;
const PICTURE = { label: '▣', tone: 'green' } as const;
const SHELL = { label: '$_', tone: 'green' } as const;
const OTHER: BadgeLook = { label: '·', tone: 'gray' };

const LOOKS: Readonly<Record<string, BadgeLook>> = {
  ts: TYPED,
  mts: TYPED,
  cts: TYPED,
  tsx: { label: 'TX', tone: 'blue' },
  js: SCRIPT,
  mjs: SCRIPT,
  cjs: SCRIPT,
  jsx: { label: 'JX', tone: 'yellow' },
  css: STYLE,
  scss: STYLE,
  less: STYLE,
  html: { label: '<>', tone: 'red' },
  json: DATA,
  jsonc: DATA,
  yaml: DATA,
  yml: DATA,
  toml: DATA,
  md: PROSE,
  mdx: PROSE,
  txt: PROSE,
  py: { label: 'PY', tone: 'blue' },
  go: { label: 'GO', tone: 'blue' },
  rs: { label: 'RS', tone: 'red' },
  java: { label: 'JA', tone: 'red' },
  sh: SHELL,
  zsh: SHELL,
  bash: SHELL,
  png: PICTURE,
  jpg: PICTURE,
  jpeg: PICTURE,
  gif: PICTURE,
  webp: PICTURE,
  svg: PICTURE,
};

/** 文件名前面的小方块：按扩展名写两个字、上一种颜色；不认识的是一个灰点。只是装饰，读屏跳过。 */
export function FileBadge(props: { readonly path: string }): ReactNode {
  const look = LOOKS[languageOfPath(props.path).toLowerCase()] ?? OTHER;
  return (
    <span className={joinClassNames(styles.badge, styles[look.tone])} aria-hidden>
      {look.label}
    </span>
  );
}
