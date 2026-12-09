import { onTestFinished } from 'vitest';

/** 假的 Window Controls Overlay：Mac 客户端里红绿灯露着时 `visible` 为真，进出全屏时变、发 geometrychange。 */
class FakeWindowControls extends EventTarget {
  private isVisible = true;

  constructor() {
    super();
    // 接口规定的名字就叫 visible
    Object.defineProperty(this, 'visible', { get: () => this.isVisible });
  }

  /** 进全屏（或者出来）：系统把红绿灯收进菜单栏（或者放回来）。 */
  toggleFullScreen(): void {
    this.isVisible = !this.isVisible;
    this.dispatchEvent(new Event('geometrychange'));
  }
}

/** 装成 Mac 客户端不全屏的样子（需求 0197）；这条测试结束时拿掉，回到浏览器页面。 */
export function stubDesktopWindow(): FakeWindowControls {
  const controls = new FakeWindowControls();
  Object.defineProperty(navigator, 'windowControlsOverlay', {
    value: controls,
    configurable: true,
  });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'windowControlsOverlay');
  });
  return controls;
}

/** 这个元素算不算窗口拖动区：`drag`、`no-drag`；没有这个元素是空字符串。 */
export function appRegionOf(selector: string): string {
  const target = document.querySelector(selector);
  if (target === null) {
    return '';
  }
  const style = getComputedStyle(target);
  return style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region');
}
