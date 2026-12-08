/** 当前客户端的系统剪贴板；只写文字，不读取。 */
export interface Clipboard {
  /**
   * 原样写入文字（允许空串）。从用户点击的模型命令中，在首次 await 前调用；浏览器可能要求安全上下文、焦点和用户激活。
   * Promise 在系统写完后完成。失败为 RemoteError：无 API 是 UNAVAILABLE，权限、焦点或激活被拒是 PERMISSION_DENIED，
   * 其他平台错误是 INTERNAL。调用模型负责显示失败；服务不重试。
   */
  writeText(text: string): Promise<void>;
}
