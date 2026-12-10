import {
  canvasViewOf,
  CARD_GAP,
  rectsOverlap,
  screenPointOf,
  SNAP_SCREEN_PX,
  snapRect,
  type Camera,
  type SnapEdge,
  type SnapGuide,
  type WorldRect,
} from '@openatelier/client-core';
import type { CardId, KeyboardPlatform } from '@openatelier/sdk';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { isPrimaryModifierHeld, primaryModifierKeyOf } from './modifier-gesture.ts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
// 画布区里画参考线的那一层（canvas-view.tsx 里放着，拖的时候这里直接往里画）
const SNAP_GUIDES_SELECTOR = '[data-snap-guides]';
// 拖动中镜头停下这么久（自动平移、滚轮平移停了），就按新的这一屏重挑一次要比的卡（需求 0222）
const RETARGET_AFTER_MS = 220;
const HALF = 2;
// 缝的标签离那一小段多远（屏幕像素）：横着的写在上面，竖着的写在右边
const GAP_LABEL_OFFSET_PX = 6;

function svgElement<Name extends keyof SVGElementTagNameMap>(
  name: Name,
  attributes: Readonly<Record<string, string>>,
): SVGElementTagNameMap[Name] {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, value);
  }
  return element;
}

/** 一条参考线画成什么：线，留缝的再在旁边标上缝宽。 */
function guideElements(guide: SnapGuide, camera: Camera): SVGElement[] {
  const from = screenPointOf(camera, guide.from);
  const to = screenPointOf(camera, guide.to);
  const line = svgElement('line', {
    x1: String(from.x),
    y1: String(from.y),
    x2: String(to.x),
    y2: String(to.y),
    'data-guide': guide.kind,
  });
  if (guide.kind === 'align') {
    return [line];
  }
  const isHorizontal = Math.abs(to.x - from.x) > Math.abs(to.y - from.y);
  const middle = { x: (from.x + to.x) / HALF, y: (from.y + to.y) / HALF };
  const label = svgElement('text', {
    x: String(isHorizontal ? middle.x : middle.x + GAP_LABEL_OFFSET_PX),
    y: String(isHorizontal ? middle.y - GAP_LABEL_OFFSET_PX : middle.y),
    'data-guide-label': isHorizontal ? 'above' : 'beside',
  });
  label.textContent = String(CARD_GAP);
  return [line, label];
}

/**
 * 一次拖动（挪卡、改大小）的对齐参考线（需求 0192）：开拖时记下眼前这一屏里别的卡，拖动中算吸附、直接往参考线那一层画，
 * 不读布局、不走 React。拖到边上自动平移、滚轮平移以后，镜头停下 {@link RETARGET_AFTER_MS} 就按新的这一屏重挑一次
 * （需求 0222）：用模型里的卡片位置和此刻的镜头算，同样不读布局；镜头每动一下只记个时刻，不在每帧的热路径上。
 * 按住主修饰键（Mac 上 ⌘，需求 0217）不吸，松开又吸；开拖前按、拖动中按下松开都马上生效。按键变了、重挑过了，都调
 * `refresh` 让拖动按此刻的指针重算一次。
 */
export class SnapSession {
  private readonly environment: CanvasEnvironment;
  private readonly except: CardId;
  private readonly layer: SVGSVGElement | null;
  private readonly refresh: () => void;
  private readonly platform: KeyboardPlatform;
  private readonly stopWatchingCamera: () => void;
  private targets: readonly WorldRect[];
  private isModifierHeld = false;
  private cameraMovedAt = 0;
  private retargetTimer: ReturnType<typeof setTimeout> | undefined;
  // 上一次画的线（屏幕坐标连成的一串）：拖动中大多数时候没吸上或吸的还是那条，没变就不碰 DOM
  private drawn = '';
  private readonly handleKey = (event: KeyboardEvent): void => {
    if (event.key === primaryModifierKeyOf(this.platform)) {
      this.isModifierHeld = event.type === 'keydown';
      this.refresh();
    }
  };

  constructor(
    environment: CanvasEnvironment,
    options: {
      readonly except: CardId;
      readonly platform: KeyboardPlatform;
      readonly refresh: () => void;
    },
  ) {
    this.environment = environment;
    this.except = options.except;
    this.refresh = options.refresh;
    this.platform = options.platform;
    this.targets = this.targetsInView();
    this.stopWatchingCamera = environment.camera.subscribe(() => this.noteCameraMoved());
    this.layer =
      environment.areaRef.current?.querySelector<SVGSVGElement>(SNAP_GUIDES_SELECTOR) ?? null;
    window.addEventListener('keydown', this.handleKey, true);
    window.addEventListener('keyup', this.handleKey, true);
  }

  /** 指针事件上带着的主修饰键：没收到按键事件（比如按着 ⌘ 才开拖）也认。 */
  followModifiers(event: MouseEvent): void {
    this.isModifierHeld = isPrimaryModifierHeld(event, this.platform);
  }

  /**
   * 吸附 `rect` 里跟着指针动的那几条边（`edges`）：返回要挪多少（世界像素），同时画出参考线；按着主修饰键时不吸、不画。
   */
  snap(rect: WorldRect, edges: ReadonlySet<SnapEdge>): { readonly x: number; readonly y: number } {
    if (this.isModifierHeld) {
      this.clear();
      return { x: 0, y: 0 };
    }
    const camera = this.environment.camera.get();
    const result = snapRect(rect, this.targets, { threshold: SNAP_SCREEN_PX / camera.zoom, edges });
    this.draw(result.guides, camera);
    return result.offset;
  }

  /** 不画参考线（这一下没吸上、要合并了、拖完了）。 */
  clear(): void {
    this.draw([], this.environment.camera.get());
  }

  /** 此刻眼前这一屏里别的卡：按模型里的位置和此刻的镜头算，不读布局。 */
  private targetsInView(): readonly WorldRect[] {
    const { viewport } = canvasViewOf(this.environment.camera.get(), this.environment.areaSize);
    return this.environment.canvas
      .getState()
      .cards.filter((card) => card.id !== this.except && rectsOverlap(card.rect, viewport))
      .map((card) => card.rect);
  }

  // 镜头每动一下只记时刻；只挂一个定时器，到点时还没停够就接着等剩下的
  private noteCameraMoved(): void {
    this.cameraMovedAt = performance.now();
    this.retargetTimer ??= setTimeout(() => this.retargetWhenSettled(), RETARGET_AFTER_MS);
  }

  private retargetWhenSettled(): void {
    const stillFor = performance.now() - this.cameraMovedAt;
    if (stillFor < RETARGET_AFTER_MS) {
      this.retargetTimer = setTimeout(
        () => this.retargetWhenSettled(),
        RETARGET_AFTER_MS - stillFor,
      );
      return;
    }
    this.retargetTimer = undefined;
    this.targets = this.targetsInView();
    this.refresh();
  }

  private draw(guides: readonly SnapGuide[], camera: Camera): void {
    const key = guides
      .map((guide) => {
        const from = screenPointOf(camera, guide.from);
        const to = screenPointOf(camera, guide.to);
        return `${guide.kind}:${String(from.x)},${String(from.y)},${String(to.x)},${String(to.y)}`;
      })
      .join(';');
    if (key === this.drawn) {
      return;
    }
    this.drawn = key;
    this.layer?.replaceChildren(...guides.flatMap((guide) => guideElements(guide, camera)));
  }

  /** 拖完：擦掉参考线，不再听 ⌘。 */
  stop(): void {
    clearTimeout(this.retargetTimer);
    this.retargetTimer = undefined;
    this.stopWatchingCamera();
    this.clear();
    window.removeEventListener('keydown', this.handleKey, true);
    window.removeEventListener('keyup', this.handleKey, true);
  }
}
