import { CARD_COLORS, type CardColor } from '@openatelier/sdk';

/** 一个网址给人看的样子。 */
export interface Site {
  /** 域名，去掉 `www.`；认不出的网址就是原文。 */
  readonly host: string;
  readonly letter: string;
  /** 小方块用哪种彩色方块色（`--oa-card-<颜色>`，上面压白字），由域名算出来，同一个网站不变。 */
  readonly color: CardColor;
}

const URL_HOST = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?(?:www\.)?(?<host>[^/:?#]+)/iu;
const HASH_FACTOR = 31;

/** 从网址取域名、首字母和颜色。 */
export function siteOf(url: string): Site {
  const host = URL_HOST.exec(url)?.groups?.['host'] ?? url;
  const hash = Array.from(host).reduce(
    (sum, character) => (sum * HASH_FACTOR + (character.codePointAt(0) ?? 0)) % CARD_COLORS.length,
    0,
  );
  return {
    host,
    letter: (host[0] ?? '?').toUpperCase(),
    color: CARD_COLORS[hash] ?? CARD_COLORS[0],
  };
}
