import { createContext, useContext } from 'react';

/**
 * 内容怎么排（需求 0270）：`frame` 照外框的大小画，内容长了自己滚（画布的卡、设置里往下开的层）；`content` 按内容长高，外面
 * 整块一起滚（设置里一页的第一层：页自己的内容、插进来的节、子页那几行）。按内容长高时没有外框的高度，交给视图的
 * `size.height` 是 0，视图别拿它排版。
 */
export type ContentFit = 'frame' | 'content';

/** 组件宿主画内容时套上：设置零件（{@link useContentFit}）按它决定撑不撑满、自己滚不滚。不套就是 `frame`。 */
export const ContentFitContext = createContext<ContentFit>('frame');

/** 这份内容现在怎么排，见 {@link ContentFit}。 */
export function useContentFit(): ContentFit {
  return useContext(ContentFitContext);
}
