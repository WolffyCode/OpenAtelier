import {
  CodeLines,
  joinClassNames,
  MarkdownCode,
  subtleScrollbar,
  useText,
  type MarkdownCodeProps,
} from '@openatelier/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import { ZoomablePicture } from './lightbox.tsx';
import { useAppearance } from './appearance-context.tsx';
import {
  drawMermaid,
  mermaidThemeOf,
  type MermaidPicture,
  type MermaidTheme,
} from './mermaid-picture.ts';
import { Panel, ViewSwitch } from './panel.tsx';
import styles from './picture.module.css';

const FLOW_ICON = 'workflow';
const ALERT_ICON = 'triangle-alert';
// 卡窄的时候最多缩到这么小，再小字就看不清了，改成横着滚
const SMALLEST_SCALE = 0.7;

type Drawing =
  | { readonly state: 'drawing' }
  | { readonly state: 'drawn'; readonly picture: MermaidPicture }
  | { readonly state: 'failed'; readonly reason: string };

// 换了源码或主题都重画；还没画好的这一版先显示源码
function useDrawing(source: string, theme: MermaidTheme): Drawing {
  const [result, setResult] = useState<{
    source: string;
    theme: MermaidTheme;
    drawing: Drawing;
  } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    const finish = (drawing: Drawing) => {
      if (isCurrent) {
        setResult({ source, theme, drawing });
      }
    };
    drawMermaid(source, theme).then(
      (picture) => finish({ state: 'drawn', picture }),
      (error: unknown) =>
        finish({ state: 'failed', reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      isCurrent = false;
    };
  }, [source, theme]);
  const isUpToDate = result?.source === source && result.theme === theme;
  return isUpToDate ? result.drawing : { state: 'drawing' };
}

/** Mermaid 代码画成的图：能切到源码、点开放大；画不出来显示源码和原因。 */
function MermaidDiagram(props: { readonly source: string }): ReactNode {
  const text = useText(messages);
  const [view, setView] = useState<'picture' | 'source'>('picture');
  const appearance = useAppearance();
  const theme = useMemo(() => mermaidThemeOf(appearance), [appearance]);
  const drawing = useDrawing(props.source, theme);
  const code = <CodeLines code={props.source} language={null} className={styles.source ?? ''} />;
  if (drawing.state === 'failed') {
    return (
      <Panel icon={ALERT_ICON} title={text.diagramFailed}>
        <div className={styles.problem}>{drawing.reason}</div>
        {code}
      </Panel>
    );
  }
  const options = [
    { value: 'picture', label: text.viewDiagram },
    { value: 'source', label: text.viewSource },
  ] as const;
  return (
    <Panel
      icon={FLOW_ICON}
      title={text.diagram}
      tools={<ViewSwitch options={options} value={view} onChange={setView} />}
    >
      {view === 'source' || drawing.state === 'drawing' ? (
        code
      ) : (
        <div className={joinClassNames(styles.diagramScroll, subtleScrollbar)}>
          <ZoomablePicture
            src={drawing.picture.url}
            alt={text.diagram}
            className={styles.diagram}
            minWidth={drawing.picture.width * SMALLEST_SCALE}
            fallback={code}
          />
        </div>
      )}
    </Panel>
  );
}

const MERMAID = 'mermaid';

/** 回复里的代码块：写完的 Mermaid 画成图，别的用自带的代码块。 */
export function ReplyCodeBlock(props: MarkdownCodeProps): ReactNode {
  if (props.language === MERMAID && !props.isGrowing) {
    return <MermaidDiagram source={props.code} />;
  }
  return <MarkdownCode {...props} />;
}
