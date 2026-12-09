import { expect, test } from 'vitest';
import { fitHeaderButtons } from './header-fit.ts';

// 标题栏能收进「⋯」的只剩「放大」「新增页签」两个（需求 0186 去掉了固定和悬浮）：放得下一个加「⋯」，就放得下两个，
// 所以要么全摆出来、要么全收进去
test('放得下就全摆出来；放不下就都收进「⋯」', () => {
  expect(fitHeaderButtons(400)).toEqual({ shown: ['maximize', 'newTab'], folded: [] });
  expect(fitHeaderButtons(228)).toEqual({ shown: ['maximize', 'newTab'], folded: [] });
  expect(fitHeaderButtons(227)).toEqual({ shown: [], folded: ['maximize', 'newTab'] });
  expect(fitHeaderButtons(60).shown).toEqual([]);
});

test('几个页签时按页签条实际占的宽度算，剩下的地方摆按钮（需求 0080）', () => {
  expect(fitHeaderButtons(400, 260)).toEqual({ shown: ['maximize', 'newTab'], folded: [] });
  expect(fitHeaderButtons(400, 300)).toEqual({ shown: [], folded: ['maximize', 'newTab'] });
  expect(fitHeaderButtons(400, 96)).toEqual(fitHeaderButtons(400));
});
