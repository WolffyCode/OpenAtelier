import { describe, expect, test } from 'vitest';
import {
  compareWithBaseline,
  entryOf,
  exportedNames,
  findMissingClasses,
  isFrozen,
  parseBaseline,
} from './check-css-modules.ts';

const CSS_FILE = 'packages/workbench/src/canvas/canvas.module.css';
const CSS = `
/* .commented 不算 */
.area { color: red; }
.status, .grid > .cell:hover { gap: 4px; }
@media (max-width: 0.5px) { .small { width: 1px; } }
:global(body.dragging) .area { cursor: grabbing; }
@keyframes pop { from { opacity: 0; } }
`;

function readCanvasCss(cssFile: string): string | undefined {
  return cssFile === CSS_FILE ? CSS : undefined;
}

describe('CSS 模块交出来的名字（需求 0223）', () => {
  test('选择器里的类、媒体查询里的类、@keyframes 的名字都算；注释、:global() 里的、数值里的点不算', () => {
    expect([...exportedNames(CSS)].toSorted()).toEqual([
      'area',
      'cell',
      'grid',
      'pop',
      'small',
      'status',
    ]);
  });
});

describe('代码里用了不存在的类', () => {
  test('styles.foo、styles["foo"]、styles?.foo 都查；有的不报，没有的带行号报出来', () => {
    const code = [
      "import styles from './canvas.module.css';",
      'const a = styles.area;',
      'const b = styles.missing;',
      "const c = styles['gone'];",
      'const d = styles?.status;',
    ].join('\n');
    expect(
      findMissingClasses('packages/workbench/src/canvas/view.tsx', code, readCanvasCss),
    ).toEqual([
      {
        file: 'packages/workbench/src/canvas/view.tsx',
        line: 3,
        usage: 'styles.missing',
        cssFile: CSS_FILE,
      },
      {
        file: 'packages/workbench/src/canvas/view.tsx',
        line: 4,
        usage: "styles['gone']",
        cssFile: CSS_FILE,
      },
    ]);
  });

  test('别的目录的模块按相对路径找；绑定的名字不叫 styles 也照查', () => {
    const code = [
      "import canvasStyles from '../canvas/canvas.module.css';",
      'const a = canvasStyles.status;',
      'const b = canvasStyles.settingsArea;',
    ].join('\n');
    expect(
      findMissingClasses('packages/workbench/src/settings/status.tsx', code, readCanvasCss).map(
        (each) => each.usage,
      ),
    ).toEqual(['canvasStyles.settingsArea']);
  });

  test('注释里、import 路径里、styles[变量] 不算', () => {
    const code = [
      "import styles from './canvas.module.css';",
      '// 以前用 styles.old',
      '/* styles.older */',
      'const key = "area";',
      'const a = styles[key];',
    ].join('\n');
    expect(
      findMissingClasses('packages/workbench/src/canvas/view.tsx', code, readCanvasCss),
    ).toEqual([]);
  });
});

describe('基线', () => {
  const inFiles = {
    file: 'plugins/files/src/client/views/tree.tsx',
    line: 12,
    usage: 'styles.gone',
    cssFile: 'plugins/files/src/client/views/tree.module.css',
  };
  const inShell = { ...inFiles, file: 'packages/workbench/src/canvas/view.tsx' };
  const inSettings = { ...inFiles, file: 'plugins/settings/src/client/views/tab.tsx' };

  test('只有冻结中的插件能进基线：plugins/settings 和插件以外的不行', () => {
    expect(isFrozen(inFiles.file)).toBe(true);
    expect(isFrozen(inSettings.file)).toBe(false);
    expect(isFrozen(inShell.file)).toBe(false);
  });

  test('基线里的照旧放过；基线外的新问题挂；改好了的基线条目要删', () => {
    const entry = entryOf(inFiles);
    expect(entry).toBe(
      'files plugins/files/src/client/views/tree.tsx:12 styles.gone → plugins/files/src/client/views/tree.module.css 里没有',
    );
    expect(compareWithBaseline([inFiles], [entry])).toEqual([]);
    expect(compareWithBaseline([inFiles, inShell], [entry])).toHaveLength(1);
    expect(compareWithBaseline([], [entry])[0]).toContain(
      '从 scripts/css-modules-baseline.json 删掉',
    );
  });

  test('壳子和 plugins/settings 里的问题写进基线也不放过', () => {
    const failures = compareWithBaseline([inSettings], [entryOf(inSettings)]);
    expect(failures).toEqual([
      `基线只放冻结中的插件里的问题，这条要当场改对：${entryOf(inSettings)}`,
    ]);
  });

  test('基线表要是一串字符串', () => {
    expect(parseBaseline('["a", "b"]')).toEqual(['a', 'b']);
    expect(() => parseBaseline('{"a": 1}')).toThrow('一串字符串');
  });
});
