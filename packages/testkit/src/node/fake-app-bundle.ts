import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 假应用包要写进 Info.plist 的：应用名（也是 `.app` 和主程序的名字）、包名、三段版本号。 */
export interface FakeAppBundleInput {
  readonly appName: string;
  readonly bundleId: string;
  readonly coreVersion: string;
}

/**
 * 在 `directory` 里写一个最小的 macOS 应用包，给出它的路径（需求 0225）：主程序是系统的 `/usr/bin/true`，
 * Info.plist 写包名、版本，带一个空的 `Frameworks`（签名工具要扫 Helper）。没签名：ad-hoc 签还是用证书签，由调用方定。
 * 软件更新的测试拿它签名、打 zip，冒充一个新版本。
 */
export function writeFakeAppBundle(directory: string, input: FakeAppBundleInput): string {
  const app = join(directory, `${input.appName}.app`);
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  mkdirSync(join(app, 'Contents', 'Frameworks'));
  copyFileSync('/usr/bin/true', join(app, 'Contents', 'MacOS', input.appName));
  const plist = join(app, 'Contents', 'Info.plist');
  execFileSync('plutil', ['-create', 'xml1', plist]);
  const entries = {
    CFBundleIdentifier: input.bundleId,
    CFBundleExecutable: input.appName,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: input.coreVersion,
  };
  for (const [key, value] of Object.entries(entries)) {
    execFileSync('plutil', ['-insert', key, '-string', value, plist]);
  }
  return app;
}
