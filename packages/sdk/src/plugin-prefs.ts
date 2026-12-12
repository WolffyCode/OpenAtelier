import type { JsonValue } from '@openatelier/protocol';

/**
 * 同步读的本机偏好（`ctx.prefs`，需求 0264、0281）：浮岛停在哪、小地图开没开这类，要在画第一帧之前读到。插件不许碰
 * `localStorage`，这是前端部分唯一的同步存法。内核在插件起来时把这个插件那一份一次读好交给它，键按插件 id 分，插件之间互不相见。
 */
export interface PluginPrefs {
  /** 插件起来那一刻记着的：读不出来、不是合法 JSON 的当没有；认不认得由插件自己核（格式变了当没有，不兼容旧数据）。 */
  readonly initial: Readonly<Record<string, unknown>>;
  /** 记一项；写不进去（禁了本地存储、存满了）内核记一条日志，这次打开照样能用，只是下次打开记不住。 */
  set(key: string, value: JsonValue): void;
}

declare module 'cordis' {
  interface Context {
    prefs: PluginPrefs;
  }
}
