/** 给界面看的失败原因：是 `Error` 用它的消息，别的转成文字。 */
export function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
