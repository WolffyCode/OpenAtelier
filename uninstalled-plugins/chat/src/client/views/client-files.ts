import { MAX_INLINE_ATTACHMENT_BYTES } from '@openatelier/sdk';
import type { ClipboardEvent } from 'react';

/** 客户端读出来、要交给内部引擎的一个文件：名字、类型和 base64 内容（粘贴的图片、拖进来的文件）。 */
export interface ClientFile {
  readonly name: string;
  readonly mimeType: string;
  readonly data: string;
}

const IMAGE_PREFIX = 'image/';
const PASTED_NAME = 'pasted';
// 系统没给类型的文件照内部引擎的叫法当二进制交
const BINARY_TYPE = 'application/octet-stream';
const DATA_URL_PARTS = 2;
// 拖动里带着文件时 types 里有这一项；拖的是一段文字就没有
const FILES_TYPE = 'Files';
const BYTES_PER_MEGABYTE = 1_048_576;

/** 粘贴板里给的名字；截图没有名字时按类型拼一个。 */
function pastedNameOf(file: File): string {
  if (file.name !== '') {
    return file.name;
  }
  const extension = file.type.slice(IMAGE_PREFIX.length);
  return `${PASTED_NAME}.${extension}`;
}

/** 读成 base64：用 data URL 读，逗号后面那一半就是。 */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      // readAsDataURL 读出来的一定是字符串
      const url = typeof reader.result === 'string' ? reader.result : '';
      const parts = url.split(',');
      resolve(parts.length === DATA_URL_PARTS ? (parts[1] ?? '') : '');
    });
    reader.addEventListener('error', () =>
      reject(reader.error ?? new Error(`读不出「${file.name}」`)),
    );
    reader.readAsDataURL(file);
  });
}

/**
 * 一起读，按给的顺序交出去。有一个超过契约的上限就整批不读：读进来要占一份内存，发出去还会撑断连接，
 * 跟引擎那边一批一起成或一起不成一致。
 */
function readEach(
  files: readonly File[],
  nameOf: (file: File) => string,
): Promise<readonly ClientFile[]> {
  const oversized = files.find((file) => file.size > MAX_INLINE_ATTACHMENT_BYTES);
  if (oversized !== undefined) {
    const limit = MAX_INLINE_ATTACHMENT_BYTES / BYTES_PER_MEGABYTE;
    return Promise.reject(new Error(`「${nameOf(oversized)}」超过 ${String(limit)}MB`));
  }
  return Promise.all(
    files.map(async (file) => ({
      name: nameOf(file),
      mimeType: file.type === '' ? BINARY_TYPE : file.type,
      data: await base64Of(file),
    })),
  );
}

/**
 * 在输入框里粘贴：粘的是图片就拦下来（不让它再粘成文字）读成 base64；粘的是文字照旧，回 `null`。
 * 几张一起粘时按粘贴板里的顺序。
 */
export function readPastedImages(
  event: ClipboardEvent<HTMLTextAreaElement>,
): Promise<readonly ClientFile[]> | null {
  const files = Array.from(event.clipboardData.files).filter((file) =>
    file.type.startsWith(IMAGE_PREFIX),
  );
  if (files.length === 0) {
    return null;
  }
  event.preventDefault();
  return readEach(files, pastedNameOf);
}

/** 这次拖动带着文件，不是一段文字。 */
export function carriesFiles(transfer: DataTransfer): boolean {
  return transfer.types.includes(FILES_TYPE);
}

/** 拖进来的一项里能交的文件：文件夹读不出内容，空文件没有东西可交，都不收。 */
function droppedFileOf(item: DataTransferItem): File | null {
  const isFolder = item.webkitGetAsEntry()?.isDirectory === true;
  if (item.kind !== 'file' || isFolder) {
    return null;
  }
  const file = item.getAsFile();
  return file !== null && file.size > 0 ? file : null;
}

/**
 * 拖进来的文件读成 base64，按拖进来的顺序。文件要在 drop 事件里当场取出来：事件过去以后 DataTransfer 就空了。
 */
export function readDroppedFiles(transfer: DataTransfer): Promise<readonly ClientFile[]> {
  const files = Array.from(transfer.items)
    .map(droppedFileOf)
    .filter((file) => file !== null);
  return readEach(files, (file) => file.name);
}
