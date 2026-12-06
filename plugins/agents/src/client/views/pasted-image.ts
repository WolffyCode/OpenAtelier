import type { ClipboardEvent } from 'react';

/** 粘贴进来的一张图：名字、类型和 base64 内容。 */
export interface PastedImage {
  readonly name: string;
  readonly mimeType: string;
  readonly data: string;
}

const IMAGE_PREFIX = 'image/';
const PASTED_NAME = 'pasted';
const DATA_URL_PARTS = 2;

/** 粘贴板里给的名字；截图没有名字时按类型拼一个。 */
function nameOf(file: File): string {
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
    reader.addEventListener('error', () => reject(reader.error ?? new Error('这张图读不出来')));
    reader.readAsDataURL(file);
  });
}

/**
 * 在输入框里粘贴：粘的是图片就读成 base64 交出去（不让它再粘成文字），粘的是文字照旧。
 * 几张一起粘时按粘贴板里的顺序一张张交。
 */
export async function pasteImages(
  event: ClipboardEvent<HTMLTextAreaElement>,
  onImage: (image: PastedImage) => void,
): Promise<void> {
  const files = Array.from(event.clipboardData.files).filter((file) =>
    file.type.startsWith(IMAGE_PREFIX),
  );
  if (files.length === 0) {
    return;
  }
  event.preventDefault();
  // 一起读，按粘贴板里的顺序交出去
  const images = await Promise.all(
    files.map(async (file) => ({
      name: nameOf(file),
      mimeType: file.type,
      data: await base64Of(file),
    })),
  );
  for (const image of images) {
    onImage(image);
  }
}
