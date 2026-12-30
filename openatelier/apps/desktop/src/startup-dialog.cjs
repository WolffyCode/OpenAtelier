/** Only a refusal to hand over leaves the previous application running and can be retried here. */
function showStartupFailure(reason, title, code, show) {
  const timedOut = code === 'oa:launch.unresponsive'
  const retryable = timedOut || code === 'oa:launch.unsaved'
  const buttons = retryable ? ['再试一次', '先不换'] : ['退出']
  if (timedOut) buttons.push('仍然换新版')
  const answer = show({
    type: 'error', message: title, detail: reason,
    buttons,
    defaultId: 0, cancelId: retryable ? 1 : 0,
  })
  if (!retryable) return 'exit'
  if (timedOut && answer === 2) return 'proceed'
  return answer === 0 ? 'retry' : 'keep'
}

function startupDetail(code, reason, writeLog) {
  if (code === 'oa:launch.unsaved' || code === 'oa:launch.unresponsive') return reason
  try {
    return reason + '\n\n日志：' + writeLog()
  } catch {
    return reason + '\n\n本次错误未能写入客户端日志。'
  }
}

module.exports = { showStartupFailure, startupDetail }
