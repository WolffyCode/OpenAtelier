import { expect, test } from 'vitest';
import { fitHeaderButtons } from './header-fit.ts';

test('放得下就全摆出来；放不下按常用程度从悬浮、固定、新增页签、放大依次收进「⋯」', () => {
  expect(fitHeaderButtons(400)).toEqual({
    shown: ['maximize', 'newTab', 'pin', 'float'],
    folded: [],
  });
  expect(fitHeaderButtons(260)).toEqual({
    shown: ['maximize', 'newTab'],
    folded: ['pin', 'float'],
  });
  expect(fitHeaderButtons(240)).toEqual({
    shown: ['maximize'],
    folded: ['newTab', 'pin', 'float'],
  });
  expect(fitHeaderButtons(172)).toEqual({
    shown: [],
    folded: ['maximize', 'newTab', 'pin', 'float'],
  });
  expect(fitHeaderButtons(60).shown).toEqual([]);
});
