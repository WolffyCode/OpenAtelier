import { expect, test } from 'vitest';
import { stackTraceOf } from './stack-trace.ts';

const BASES = { cwd: '/repo', homePath: '/data/tester' };
const NODE_OUTPUT = `
> node src/main.ts

TypeError: Cannot read properties of null (reading 'animate')
    at slide (/repo/src/slide.ts:18:9)
    at file:///repo/src/main.ts:4:1
    at commitRoot (/repo/node_modules/react-dom/index.js:100:2)
    at async Module.run (node:internal/modules/run_main:1:2)

Node.js v24.0.0
`;
const PYTHON_OUTPUT = `
Traceback (most recent call last):
  File "/repo/app/main.py", line 12, in <module>
    run()
  File "/usr/lib/python3.12/site-packages/lib.py", line 3, in call
    return fn()
  File "/repo/app/work.py", line 7, in work
    raise ValueError("坏的值")
ValueError: 坏的值
`;

test('JavaScript：类型、那句话、每一层；自己的代码写成对话目录里的相对路径，依赖和运行时标出来', () => {
  expect(stackTraceOf(NODE_OUTPUT, BASES)).toEqual({
    type: 'TypeError',
    message: "Cannot read properties of null (reading 'animate')",
    frames: [
      { name: 'slide', path: 'src/slide.ts', line: 18, isOwn: true },
      { name: null, path: 'src/main.ts', line: 4, isOwn: true },
      { name: 'commitRoot', path: 'node_modules/react-dom/index.js', line: 100, isOwn: false },
      { name: 'Module.run', path: 'node:internal/modules/run_main', line: 1, isOwn: false },
    ],
  });
});

test('Python：最里面的一层排最前', () => {
  expect(stackTraceOf(PYTHON_OUTPUT, BASES)).toEqual({
    type: 'ValueError',
    message: '坏的值',
    frames: [
      { name: 'work', path: 'app/work.py', line: 7, isOwn: true },
      { name: 'call', path: '/usr/lib/python3.12/site-packages/lib.py', line: 3, isOwn: false },
      { name: null, path: 'app/main.py', line: 12, isOwn: true },
    ],
  });
});

test('只有一句错误、没有调用栈的不算；普通输出认不出来', () => {
  expect(stackTraceOf('TypeError: 坏了\n再见', BASES)).toBeNull();
  expect(stackTraceOf('    at 10:30 开会', BASES)).toBeNull();
  expect(stackTraceOf('', { cwd: null, homePath: null })).toBeNull();
});

test('对话目录外、主目录下的文件写成 ~/…，别处的原样', () => {
  const output = [
    'TypeError: 读不到',
    '    at load (/data/tester/lib/load.ts:3:1)',
    '    at main (/opt/tool/main.js:9:2)',
  ].join('\n');
  expect(stackTraceOf(output, BASES)?.frames.map((frame) => frame.path)).toEqual([
    '~/lib/load.ts',
    '/opt/tool/main.js',
  ]);
});
