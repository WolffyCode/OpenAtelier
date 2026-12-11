/**
 * 重新生成源清单的 JSON Schema：`packages/sdk/plugin.schema.json`（需求 0106、0242）。改了 protocol 里源清单的声明以后跑
 * `pnpm write:plugin-schema`；文件跟声明对不上时 sdk 的单测会失败，提示跑它。
 */
import { writeFile } from 'node:fs/promises';
import { sourceManifestJsonSchema } from '@openatelier/sdk';

const SCHEMA_FILE = new URL('../packages/sdk/plugin.schema.json', import.meta.url);
// 跟 Prettier 排出来的一样，生成完不用再格式化
const INDENT = 2;

await writeFile(SCHEMA_FILE, `${JSON.stringify(sourceManifestJsonSchema(), null, INDENT)}\n`);
