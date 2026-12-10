import type { AppUpdateContext, PreviousRelease } from '@openatelier/protocol';
import type { AppBuildInfo } from '@openatelier/web/desktop-bridge';

/** Electron 代理规则里的类型换成 host 认的地址开头；SOCKS 这类 host 用不了。 */
const PROXY_SCHEMES: Readonly<Record<string, string>> = { PROXY: 'http', HTTPS: 'https' };

/**
 * 交给 host 的软件更新上下文（需求 0225）：钥匙和身份都从这个包自己的 app.json 来，不读运行中应用的签名。
 * app.json 没有发版钥匙（开发版、ad-hoc 签的 alpha 包）是 undefined，host 不查更新。
 */
export function appUpdateContextOf(input: {
  readonly appInfo: AppBuildInfo;
  /** 运行中的 `.app`。 */
  readonly appBundle: string;
  readonly previous: PreviousRelease | undefined;
  /** 去哪查：正式包是 `RELEASE_SITE_URL`，测试包可以由测试开关换掉。 */
  readonly baseUrl: string;
}): AppUpdateContext | undefined {
  const { appInfo } = input;
  if (appInfo.releaseKeys === null) {
    return undefined;
  }
  return {
    indexPublicKey: appInfo.releaseKeys.indexPublicKey,
    certificateSha1: appInfo.releaseKeys.certificateSha1,
    baseUrl: input.baseUrl,
    appBundle: input.appBundle,
    appName: appInfo.identity.appName,
    bundleId: appInfo.identity.bundleId,
    ...(input.previous === undefined ? {} : { previous: input.previous }),
  };
}

/**
 * 把 Electron 解析出的代理规则（`session.resolveProxy` 的结果，比如 `PROXY 127.0.0.1:7897; DIRECT`）换成 host 认的
 * `http://主机:端口`：只看第一条。`DIRECT`（直连）和 host 用不了的 SOCKS 都是 undefined。
 */
export function proxyUrlOf(rule: string): string | undefined {
  const [first = ''] = rule.split(';');
  const [kind = '', hostAndPort] = first.trim().split(/\s+/);
  const scheme = PROXY_SCHEMES[kind];
  return scheme === undefined || hostAndPort === undefined
    ? undefined
    : `${scheme}://${hostAndPort}`;
}
