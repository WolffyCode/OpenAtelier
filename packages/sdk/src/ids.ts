declare const idBrand: unique symbol;

/** 带品牌的字符串 id：同是字符串，画布、卡片、页签的 id 不能互相传错。 */
export type BrandedId<Brand extends string> = string & { readonly [idBrand]: Brand };

/** 画布的 id，以 `canvas_` 开头，在整个客户端里唯一。 */
export type CanvasId = BrandedId<'CanvasId'>;

/** 卡片的 id，以 `card_` 开头，在整个客户端里唯一。 */
export type CardId = BrandedId<'CardId'>;

/** 页签的 id，以 `tab_` 开头，在整个客户端里唯一；页签换卡、换位置都不变。 */
export type TabId = BrandedId<'TabId'>;
