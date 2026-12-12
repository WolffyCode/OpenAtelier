/**
 * 把插件包里的样式表插进页面（需求 0269），等它载完；回撤掉它的函数。插件页面加载器在 import 入口之前调，样式跟着插件的 fiber 撤。
 * @throws 载不进（取不到、不是样式表）时，插进去的那个 `<link>` 先拿掉
 */
export function loadStylesheet(url: string): Promise<() => void> {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  const loaded = new Promise<() => void>((resolve, reject) => {
    link.addEventListener('load', () => resolve(() => link.remove()), { once: true });
    link.addEventListener(
      'error',
      () => {
        link.remove();
        reject(new Error(`样式表 ${url} 没载进来`));
      },
      { once: true },
    );
  });
  document.head.append(link);
  return loaded;
}
