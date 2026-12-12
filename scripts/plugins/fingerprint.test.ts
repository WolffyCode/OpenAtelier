import { describe, expect, test } from 'vitest';
import { canonicalJson, fingerprintOf, fingerprintOfManifest } from './fingerprint.ts';

const CORE = {
  id: 'tester.a',
  registrations: { components: [{ type: 'tester.a/b' }] },
  parts: ['page'],
};
const FILES = { 'page.js': 'aa', 'assets/图 标.svg': 'bb' };

describe('指纹（需求 0241）', () => {
  test('按键排好、去掉空白：键的先后不影响', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { f: 2, e: 3 }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[1,{"e":3,"f":2}]},"b":1}',
    );
  });

  test('同样的清单和文件，键、文件的先后不同，指纹一样', () => {
    const reordered = { parts: ['page'], registrations: CORE.registrations, id: 'tester.a' };
    const filesReordered = { 'assets/图 标.svg': 'bb', 'page.js': 'aa' };
    expect(fingerprintOf(reordered, filesReordered)).toBe(fingerprintOf(CORE, FILES));
  });

  test('哪个文件的内容变了、文件换了路径、清单变了，指纹都变', () => {
    const base = fingerprintOf(CORE, FILES);
    expect(fingerprintOf(CORE, { ...FILES, 'page.js': 'cc' })).not.toBe(base);
    expect(fingerprintOf(CORE, { 'main.js': 'aa', 'assets/图 标.svg': 'bb' })).not.toBe(base);
    expect(fingerprintOf({ ...CORE, parts: ['page', 'style'] }, FILES)).not.toBe(base);
  });

  test('路径和内容的分隔不会让两组文件撞成一样', () => {
    expect(fingerprintOf(CORE, { ab: 'c' })).not.toBe(fingerprintOf(CORE, { a: 'bc' }));
  });

  test('从完整的产物清单现算：去掉版本、构建、变更、文件表、指纹以后跟打包时算的一样（需求 0247）', () => {
    const full = {
      ...CORE,
      version: '0.1.0-beta',
      build: { commit: 'abcd1234', committedAt: '2026-12-11T00:00:00Z' },
      changes: [{ version: '0.1.0-beta', title: 'feat: x', commit: 'abcd1234' }],
      files: FILES,
      fingerprint: 'whatever',
    };
    expect(fingerprintOfManifest(full, FILES)).toBe(fingerprintOf(CORE, FILES));
    expect(fingerprintOfManifest({ ...full, parts: ['host'] }, FILES)).not.toBe(
      fingerprintOf(CORE, FILES),
    );
  });
});
