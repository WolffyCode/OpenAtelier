/** 文字里提到的一个文件。 */
export interface FileRef {
  readonly path: string;
  readonly name: string;
  readonly line: number | null;
}

const FILE_TEXT = /^(?<path>[^\s:*?"'<>|`$(){};,=]+)(?::(?<line>\d+)(?:[:-]\d+)*)?$/u;
const HAS_EXTENSION = /[^/\\]\.[A-Za-z][A-Za-z0-9]{0,9}$/u;
const HAS_DIRECTORY = /[/\\]/u;
const URL_OR_PACKAGE = /^(?:[a-z][a-z0-9+.-]*:\/\/|@[^/]+\/[^/]+$)/iu;
// 没写目录时，只认这些扩展名：`Math.max`、`v1.2`、`example.com` 不是文件
const FILE_EXTENSIONS = new Set(
  (
    'ts tsx mts cts js jsx mjs cjs json jsonc css scss less html vue svelte md mdx txt yaml yml toml ini env ' +
    'lock py rb go rs java kt swift c h cc cpp hpp cs php sh zsh bash sql graphql proto xml svg png jpg ' +
    'jpeg gif webp pdf csv tsv log'
  ).split(' '),
);
// 写法像文件、其实是名字的几个
const PRODUCT_NAMES = /^(?:node|next|nuxt|vue|three|express|d3|chart)\.js$/iu;

function isFileName(name: string): boolean {
  const extension = HAS_EXTENSION.test(name) ? name.slice(name.lastIndexOf('.') + 1) : '';
  return FILE_EXTENSIONS.has(extension.toLowerCase()) && !PRODUCT_NAMES.test(name);
}

/** 一小段文字是不是一个文件：`src/a.ts`、`a.ts:12`、`src/a.ts:12-20`；不像的返回 `null`，不猜。 */
export function fileRefOf(text: string): FileRef | null {
  const groups = FILE_TEXT.exec(text)?.groups;
  if (groups === undefined || URL_OR_PACKAGE.test(text)) {
    return null;
  }
  const path = groups['path'] ?? '';
  const name = path.split(HAS_DIRECTORY).at(-1) ?? path;
  const isFile = HAS_DIRECTORY.test(path) ? HAS_EXTENSION.test(path) : isFileName(name);
  if (!isFile) {
    return null;
  }
  const line = groups['line'];
  return { path, name, line: line === undefined ? null : Number(line) };
}
