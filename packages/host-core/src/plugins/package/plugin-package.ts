/**
 * `@openatelier/host-core/plugin-package`（需求 0241）：插件包的打、拆、核。host 在线装、本地导入用拆和核，`scripts/` 的
 * 打包命令用打（zip）和自查。
 */
export { MANIFEST_FILE, SIGNATURE_FILE } from '../store/verify-files.ts';
export {
  MAX_UNPACKED_BYTES,
  MAX_UNPACKED_FILES,
  unpackPluginPackage,
  type Rejected,
  type Unpacked,
  type UnpackRejection,
} from './unpack-plugin.ts';
export {
  verifyPluginPackage,
  type ListedPackage,
  type PackageExpectation,
  type VerifyResult,
} from './verify-plugin.ts';
export { writeZip, type ZipSource } from './zip.ts';
