/** 一个网址给人看的样子。 */
export interface Site {
  /** 域名，去掉 `www.`；认不出的网址就是原文。 */
  readonly host: string;
  readonly letter: string;
  /** 小方块的色相，由域名算出来，同一个网站不变。 */
  readonly hue: number;
}

const URL_HOST = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?(?:www\.)?(?<host>[^/:?#]+)/iu;
const HUES = 360;
const HASH_FACTOR = 31;

/** 从网址取域名、首字母和颜色。 */
export function siteOf(url: string): Site {
  const host = URL_HOST.exec(url)?.groups?.['host'] ?? url;
  const hue = Array.from(host).reduce(
    (hash, character) => (hash * HASH_FACTOR + (character.codePointAt(0) ?? 0)) % HUES,
    0,
  );
  return { host, letter: (host[0] ?? '?').toUpperCase(), hue };
}
