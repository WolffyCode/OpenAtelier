import { describe, expect, test } from 'vitest';
import { fileIconOf, folderIconOf, iconTablesOf, type IconManifest } from './file-icons.ts';

const MANIFEST: IconManifest = {
  iconDefinitions: {
    file: { iconPath: './../icons/file.svg' },
    typescript: { iconPath: './../icons/typescript.svg' },
    test_ts: { iconPath: './../icons/test-ts.svg' },
    latex: { iconPath: './../icons/latex.clone.svg' },
  },
  fileNames: { 'README.md': 'readme', 'package.json': 'nodejs' },
  fileExtensions: { ts: 'typescript', 'spec.ts': 'test_ts', bashrc: 'console' },
  folderNames: { src: 'folder-src', Docs: 'folder-docs' },
  folderNamesExpanded: { src: 'folder-src-open' },
  file: 'file',
  folder: 'folder',
  folderExpanded: 'folder-open',
};
const TABLES = iconTablesOf(MANIFEST);

describe('文件图标', () => {
  test('先按完整文件名（不分大小写），再按从长到短的扩展名，都没有用默认', () => {
    expect(fileIconOf('readme.MD', TABLES)).toBe('readme');
    expect(fileIconOf('button.spec.ts', TABLES)).toBe('test_ts');
    expect(fileIconOf('index.TS', TABLES)).toBe('typescript');
    expect(fileIconOf('LICENSE', TABLES)).toBe('file');
    expect(fileIconOf('.bashrc', TABLES)).toBe('console');
  });

  test('文件夹按名字分收起、展开；没有专门图标的用默认的', () => {
    expect(folderIconOf('src', false, TABLES)).toBe('folder-src');
    expect(folderIconOf('SRC', true, TABLES)).toBe('folder-src-open');
    expect(folderIconOf('docs', false, TABLES)).toBe('folder-docs');
    expect(folderIconOf('docs', true, TABLES)).toBe('folder-open');
    expect(folderIconOf('misc', false, TABLES)).toBe('folder');
  });

  test('图标的文件名从清单里取：换了颜色的那些是 <id>.clone.svg', () => {
    expect(TABLES.iconFiles.get('latex')).toBe('latex.clone.svg');
    expect(TABLES.iconFiles.get('test_ts')).toBe('test-ts.svg');
  });
});
