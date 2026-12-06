/** 调用栈的一层。 */
export interface StackFrame {
  /** 函数名；没有名字的为 `null`。 */
  readonly name: string | null;
  /** 文件，去掉了 `file://` 和工作目录。 */
  readonly path: string;
  readonly line: number;
  /** 自己的代码；依赖、运行时自己的不算。 */
  readonly isOwn: boolean;
}

/** 从命令输出里认出来的一次报错：最里面的那层排在最前。 */
export interface StackTrace {
  readonly type: string;
  readonly message: string;
  readonly frames: readonly StackFrame[];
}

const JS_ERROR =
  /^(?:Uncaught |Unhandled )?(?<type>[A-Z]\w*(?:Error|Exception))(?: \[\w+\])?: (?<message>.*)$/u;
const JS_FRAME = /^\s+at (?:(?:async )?(?<name>.+?) \()?(?<path>[^()]+?):(?<line>\d+):\d+\)?$/u;
const PYTHON_START = 'Traceback (most recent call last):';
const PYTHON_FRAME = /^ {2}File "(?<path>.+)", line (?<line>\d+)(?:, in (?<name>.+))?$/u;
const PYTHON_ERROR = /^(?<type>[A-Za-z_][\w.]*)(?:: (?<message>.*))?$/u;
const FOREIGN_PATH =
  /(?:^|[\\/])(?:node_modules|site-packages|dist-packages)[\\/]|^node:|^internal[\\/]|[\\/]lib[\\/]python\d|^</u;
const FILE_URL = /^file:\/\//u;
const ANONYMOUS = new Set(['<anonymous>', 'Object.<anonymous>', '<module>']);

function frameOf(groups: Record<string, string | undefined>, cwd: string | null): StackFrame {
  const fullPath = (groups['path'] ?? '').replace(FILE_URL, '');
  const name = groups['name'] ?? null;
  const isInCwd = cwd !== null && fullPath.startsWith(`${cwd}/`);
  return {
    name: name === null || ANONYMOUS.has(name) ? null : name,
    path: isInCwd ? fullPath.slice(cwd.length + 1) : fullPath,
    line: Number(groups['line']),
    isOwn: !FOREIGN_PATH.test(fullPath),
  };
}

// 报错那句话可以有好几行，第一层调用之前的都算
function javascriptTrace(lines: readonly string[], cwd: string | null): StackTrace | null {
  const firstFrame = lines.findIndex((line) => JS_FRAME.test(line));
  const start = lines
    .slice(0, Math.max(firstFrame, 0))
    .findLastIndex((line) => JS_ERROR.test(line));
  const groups = JS_ERROR.exec(lines[start] ?? '')?.groups;
  if (groups === undefined) {
    return null;
  }
  const afterError = lines.slice(firstFrame);
  const end = afterError.findIndex((line) => !JS_FRAME.test(line));
  const frames = afterError
    .slice(0, end === -1 ? undefined : end)
    .map((line) => frameOf(JS_FRAME.exec(line)?.groups ?? {}, cwd));
  const message = [groups['message'] ?? '', ...lines.slice(start + 1, firstFrame)]
    .join('\n')
    .trim();
  return { type: groups['type'] ?? '', message, frames };
}

// Python 最里面的一层在最后，倒过来；每层下面的源码行不要
function pythonTrace(lines: readonly string[], cwd: string | null): StackTrace | null {
  const start = lines.lastIndexOf(PYTHON_START);
  if (start === -1) {
    return null;
  }
  const body = lines.slice(start + 1);
  const end = body.findIndex((line) => line !== '' && !line.startsWith(' '));
  const groups = PYTHON_ERROR.exec(body[end] ?? '')?.groups;
  if (groups === undefined) {
    return null;
  }
  const frames = body.slice(0, end).flatMap((line) => {
    const frame = PYTHON_FRAME.exec(line)?.groups;
    return frame === undefined ? [] : [frameOf(frame, cwd)];
  });
  return {
    type: groups['type'] ?? '',
    message: groups['message'] ?? '',
    frames: frames.toReversed(),
  };
}

/** 从命令输出（已经去掉终端控制码）里认一次报错：JavaScript 的第一个、Python 的最后一个；认不出返回 `null`。 */
export function stackTraceOf(output: string, cwd: string | null): StackTrace | null {
  const lines = output.split('\n');
  const trace = pythonTrace(lines, cwd) ?? javascriptTrace(lines, cwd);
  return trace === null || trace.frames.length === 0 ? null : trace;
}
