// 配置文件的文字：读、按项改、导出给编辑器用的 JSON Schema。只有 host 用，经子路径 `@openatelier/config/file` 拿，
// 页面不用打包 JSONC 解析器
import type { ConfigChange, ConfigProblem, JsonValue } from '@openatelier/protocol';
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  getNodeValue,
  modify,
  parseTree,
  printParseErrorCode,
  type Edit,
  type FormattingOptions,
  type Node,
  type ParseError,
} from 'jsonc-parser';
import { z } from 'zod';
import { configPaths } from './paths.ts';
import { FILE_KEYS, type ConfigDefinition } from './definition.ts';
import { keepValidItems, type ConfigItems } from './valid-items.ts';

/** 读文字时发现的一处问题：还不知道是哪个文件；`detail` 是解析器、校验库的原文，只给日志用。 */
export interface ConfigTextProblem extends Omit<ConfigProblem, 'file'> {
  readonly detail: string;
}

/** 读出来的结果：`broken` 是整个解析不了，调用方保留上一次的值。 */
export type ConfigReading =
  | { readonly kind: 'broken'; readonly problem: ConfigTextProblem }
  | {
      readonly kind: 'read';
      readonly values: ConfigItems;
      readonly problems: readonly ConfigTextProblem[];
    };

const JSONC_OPTIONS = { allowTrailingComma: true, allowEmptyContent: true } as const;
const DEFAULT_TAB_SIZE = 2;
const FIRST_INDENTATION = /^([\t ]+)"/mu;
const TAB = '\t';
const COMMA = ',';
const SPACES = /^[\t ]*/u;

function positionAt(text: string, offset: number): ConfigProblem['position'] {
  const linesBefore = text.slice(0, offset).split('\n');
  return { line: linesBefore.length, column: (linesBefore.at(-1) ?? '').length + 1 };
}

function broken(text: string, offset: number, detail: string): ConfigReading {
  const position = positionAt(text, offset);
  return { kind: 'broken', problem: { kind: 'syntax', path: [], position, detail } };
}

/** 版本比程序认得的新时的问题；不新、没写时是空的。 */
function newerVersionProblems(
  config: ConfigDefinition,
  text: string,
  root: Node,
): ConfigTextProblem[] {
  const node = findNodeAtLocation(root, [FILE_KEYS.version]);
  const version: unknown = node === undefined ? undefined : getNodeValue(node);
  if (node === undefined || typeof version !== 'number' || version <= config.version) {
    return [];
  }
  const detail = `文件是第 ${version} 版，这里只认得到第 ${config.version} 版`;
  const position = positionAt(text, node.offset);
  return [{ kind: 'newer-version', path: [FILE_KEYS.version], position, detail }];
}

/** 读一个配置文件的文字：允许注释和行尾逗号；没有内容就是什么都没写；某一项不对只去掉这一项。 */
export function readConfigText(config: ConfigDefinition, text: string): ConfigReading {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, JSONC_OPTIONS);
  const [firstError] = errors;
  if (firstError !== undefined) {
    return broken(text, firstError.offset, printParseErrorCode(firstError.error));
  }
  if (root === undefined) {
    return { kind: 'read', values: {}, problems: [] };
  }
  if (root.type !== 'object') {
    return broken(text, root.offset, '最外层不是对象');
  }
  const written: ConfigItems = getNodeValue(root);
  const { values, invalid } = keepValidItems(config, written);
  const invalidProblems = invalid.map(({ path, reason }): ConfigTextProblem => {
    const node = findNodeAtLocation(root, [...path]) ?? root;
    const position = positionAt(text, node.offset);
    return { kind: 'invalid', path, position, detail: reason };
  });
  const problems = [...newerVersionProblems(config, text, root), ...invalidProblems];
  return { kind: 'read', values, problems };
}

/** 照文件里第一处缩进来，跟用户自己的排版一致。 */
function formattingOf(text: string): FormattingOptions {
  const indentation = FIRST_INDENTATION.exec(text)?.[1];
  return {
    insertSpaces: indentation?.startsWith(TAB) !== true,
    tabSize: indentation?.length ?? DEFAULT_TAB_SIZE,
  };
}

function nested(path: readonly string[], value: JsonValue): JsonValue {
  return path.reduceRight<JsonValue>((inner, key) => ({ [key]: inner }), value);
}

/** 路上写成了别的类型的那一层：它下面放不进东西，要整个换掉。返回它在 `path` 里是第几层。 */
function wrongLayerDepth(root: Node, path: readonly string[]): number | undefined {
  const depths = path.slice(1).map((_key, index) => index + 1);
  return depths.find((depth) => {
    const layer = findNodeAtLocation(root, path.slice(0, depth));
    return layer !== undefined && layer.type !== 'object';
  });
}

/** `from` 之后的第一个逗号，中间只隔着空白和注释；先碰到别的就没有。 */
function commaAfter(text: string, from: number): Edit[] {
  const scanner = createScanner(text, true);
  scanner.setPosition(from);
  scanner.scan();
  const offset = scanner.getTokenOffset();
  return text[offset] === COMMA ? [{ offset, length: COMMA.length, content: '' }] : [];
}

/** 去掉 `start` 到 `end`：占着整行就连这一行去掉，不然连它后面的空格去掉。 */
function cutting(text: string, start: number, end: number): Edit {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const spacesAfter = SPACES.exec(text.slice(end))?.[0].length ?? 0;
  const isLineEnd = text.startsWith('\n', end + spacesAfter);
  const isWholeLine = isLineEnd && text.slice(lineStart, start).trim() === '';
  const cutStart = isWholeLine ? lineStart : start;
  const cutEnd = end + spacesAfter + (isWholeLine ? 1 : 0);
  return { offset: cutStart, length: cutEnd - cutStart, content: '' };
}

/**
 * 去掉一项和它的逗号，别的原样留着。不用 jsonc-parser 自带的删除：它把前一项到这一项之间的注释一起删掉。
 */
function removeItem(text: string, value: Node): string {
  const property = value.parent;
  const siblings = property?.parent?.children;
  if (property === undefined || siblings === undefined) {
    return text;
  }
  const end = property.offset + property.length;
  const [ownComma] = commaAfter(text, end);
  if (ownComma !== undefined && text.slice(end, ownComma.offset).trim() === '') {
    return applyEdits(text, [cutting(text, property.offset, ownComma.offset + COMMA.length)]);
  }
  const previous = siblings[siblings.indexOf(property) - 1];
  const previousComma =
    previous === undefined ? [] : commaAfter(text, previous.offset + previous.length);
  const comma = ownComma === undefined ? previousComma : [ownComma];
  return applyEdits(text, [...comma, cutting(text, property.offset, end)]);
}

function applyChange(text: string, change: ConfigChange): string {
  const root = parseTree(text, [], JSONC_OPTIONS);
  if (root === undefined) {
    throw new Error('没有内容的文件没法按项改');
  }
  const path = [...change.path];
  if (change.op === 'remove') {
    const written = findNodeAtLocation(root, path);
    return written === undefined ? text : removeItem(text, written);
  }
  const depth = wrongLayerDepth(root, path) ?? path.length;
  const value = nested(path.slice(depth), change.value);
  const options = { formattingOptions: formattingOf(text) };
  return applyEdits(text, modify(text, path.slice(0, depth), value, options));
}

function newFileText(config: ConfigDefinition): string {
  const content = {
    [FILE_KEYS.schema]: configPaths(config.category).schemaReference,
    [FILE_KEYS.version]: config.version,
  };
  return `${JSON.stringify(content, null, DEFAULT_TAB_SIZE)}\n`;
}

/**
 * 按顺序改几项，只动文字里的那几处；还没有内容时先建一份带 `$schema` 和 `version` 的，原来的注释留在前面。
 * 不校验改成的值，也不看文件解析得了不：调用方改之前、改之后各用 {@link readConfigText} 看一遍。
 */
export function editConfigText(
  config: ConfigDefinition,
  text: string,
  changes: readonly ConfigChange[],
): string {
  const hasContent = parseTree(text, [], JSONC_OPTIONS) !== undefined;
  const comments = text.trim() === '' ? '' : `${text.trimEnd()}\n`;
  const base = hasContent ? text : `${comments}${newFileText(config)}`;
  return changes.reduce(applyChange, base);
}

/** 给编辑器用的 JSON Schema：手改配置文件时有补全和校验。 */
export function configJsonSchema(config: ConfigDefinition): object {
  const { properties, ...rest } = z.toJSONSchema(config.schema, { io: 'input' });
  return {
    ...rest,
    properties: {
      [FILE_KEYS.schema]: { type: 'string' },
      [FILE_KEYS.version]: { type: 'integer', maximum: config.version },
      ...properties,
    },
  };
}
