/** `execFileSync` 抛的错是不是子进程跑完了、退出码不是 0（跟起不来区分开：那种要原样抛出）。 */
export function isFailedChild(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && typeof Reflect.get(error, 'status') === 'number'
  );
}
