import type { AvoidApi } from '@openatelier/sdk';
import { popoverPlacement, type PlaceMenu } from '@openatelier/ui';

/**
 * 从贴着窗口边的那一条（避让区里登记的框）上 `anchor` 那个按钮弹出的东西放在哪（需求 0273）：弹出时才读那一条的框和边、量按钮；
 * 没有那一条或按钮时放在窗口左上角。画布不去摸那一条的元素，只读它登记的框。
 */
export function placeBesideBar(avoid: AvoidApi, anchor: () => Element | null): PlaceMenu {
  return (popup) => {
    const { box, edge } = avoid.current();
    const button = anchor();
    if (box === null || button === null) {
      return { left: 0, top: 0 };
    }
    const { x, y, width, height } = button.getBoundingClientRect();
    const placed = popoverPlacement({
      edge,
      bar: box,
      anchor: { x, y, width, height },
      popup,
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    return { left: placed.x, top: placed.y };
  };
}
