#!/bin/sh
# 换包脚本（需求 0226，照 yyvpn 的接力脚本）：应用退出以后由它把新包换上去、打开，等新版报告起好；等不到就换回旧包。
# 主进程把它从应用包里拷到系统临时目录（文件名带随机串）再用 /bin/sh 独立拉起，跑完删掉自己：换包的时候应用包本身正被挪走。
# 文件名都由主进程按 host-core 的 appUpdatePaths 算好当参数传进来，这里不拼名字。
#
# 两种模式：
#   install    装新版：更旧的「上一个」挪进 trash 目录（新版打开后在后台删），当前包挪成「上一个」，新包放回原位
#   swap-back  回到上一个版本：当前包和「上一个」对调，不动别的
# 等不到起好标记时照原样对调回去（装新版时新包回到 staging，由主进程下次启动清掉；回不去的挪进 trash，不留在原位）。
#
# 每次挪都先确认目标还没有东西：BSD mv 的目标是已有的目录时，会把源挪进它里面（A.app/app-<版本>），而不是换掉它。
#
# 变量一律写成 ${变量}：$变量 后面紧跟中文时 bash 会把中文当成变量名的一部分，set -u 下正好在换到一半时退出
# （pnpm check:shell 查）。
set -u
# 从访达打开的应用环境里没有 LANG，脚本会跑在 C locale 下：ps 把路径里的中文转义成 M-dM-8… 这样，按路径就认不出进程
LC_ALL=en_US.UTF-8
export LC_ALL

# 结果文件的格式号，跟 @openatelier/protocol 的 APP_INSTALL_RESULT_FORMAT 一致；测试拿那边的 schema 核这里写出的 JSON
RESULT_FORMAT=1
TICK_SECONDS=0.2
TICKS_PER_SECOND=5
# 残留的 host、supervisor，新版的进程：先请它退，这么多秒还在就强杀
TERMINATE_WAIT_SECONDS=10
# host 判锁时允许的开机时刻误差（apps/host/src/host-lock.ts 的 BOOT_INSTANT_TOLERANCE_MS）
BOOT_TOLERANCE_SECONDS=5
EXIT_USAGE=64

mode=''
old_pid=''
current_app=''
new_app=''
previous_app=''
previous_dir=''
trash_dir=''
from_version=''
to_version=''
trial_file=''
result_file=''
healthy_marker=''
host_lock=''
singleton_lock=''
executable_name=''
launch=''
log_file=''
exit_wait_seconds=''
health_wait_seconds=''

# 参数不对：主进程的 bug，什么都不动，删掉自己退出
usage_error() {
  echo "换包脚本：${1}" >&2
  rm -f "$0"
  exit "${EXIT_USAGE}"
}

while [ "$#" -ge 2 ]; do
  case "${1}" in
    --mode) mode=${2} ;;
    --old-pid) old_pid=${2} ;;
    --current-app) current_app=${2} ;;
    --new-app) new_app=${2} ;;
    --previous-app) previous_app=${2} ;;
    --previous-dir) previous_dir=${2} ;;
    --trash-dir) trash_dir=${2} ;;
    --from-version) from_version=${2} ;;
    --to-version) to_version=${2} ;;
    --trial-file) trial_file=${2} ;;
    --result-file) result_file=${2} ;;
    --healthy-marker) healthy_marker=${2} ;;
    --host-lock) host_lock=${2} ;;
    --singleton-lock) singleton_lock=${2} ;;
    --executable-name) executable_name=${2} ;;
    --launch) launch=${2} ;;
    --log-file) log_file=${2} ;;
    --exit-wait-seconds) exit_wait_seconds=${2} ;;
    --health-wait-seconds) health_wait_seconds=${2} ;;
    *) usage_error "不认识的参数 ${1}" ;;
  esac
  shift 2
done

for required in "${mode}" "${old_pid}" "${current_app}" "${new_app}" "${previous_app}" \
  "${previous_dir}" "${trash_dir}" "${from_version}" "${to_version}" "${trial_file}" \
  "${result_file}" "${healthy_marker}" "${host_lock}" "${singleton_lock}" \
  "${executable_name}" "${launch}" "${log_file}" "${exit_wait_seconds}" "${health_wait_seconds}"; do
  if [ -z "${required}" ]; then
    usage_error '少了参数'
  fi
done
case "${mode}:${launch}" in
  install:open | install:direct | swap-back:open | swap-back:direct) ;;
  *) usage_error "--mode 或 --launch 不对：${mode}、${launch}" ;;
esac

mkdir -p "$(dirname "${log_file}")"
my_uid=$(id -u)
main_program="${current_app}/Contents/MacOS/${executable_name}"

log() {
  printf '%s [换包脚本 %s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "${mode}" "${1}" >> "${log_file}"
}

now() {
  date -u '+%Y-%m-%dT%H:%M:%SZ'
}

# 先写临时文件再改名：主进程不会读到写了一半的 JSON
write_json() {
  printf '%s\n' "${2}" > "${1}.writing" && mv "${1}.writing" "${1}"
}

write_result() {
  reason_field=''
  if [ -n "${2}" ]; then
    reason_field=",\"reason\":\"${2}\""
  fi
  write_json "${result_file}" "{\"format\":${RESULT_FORMAT},\"mode\":\"${mode}\",\"outcome\":\"${1}\",\"from\":\"${from_version}\",\"to\":\"${to_version}\"${reason_field},\"at\":\"$(now)\"}"
}

is_running() {
  ps -p "${1}" > /dev/null 2>&1
}

launch_app() {
  if [ "${launch}" = 'direct' ]; then
    # 自动测试用（测试包才会传 direct）：直接执行主程序，环境变量带得进去，不经 LaunchServices、不进程序坞
    "${1}/Contents/MacOS/${executable_name}" > /dev/null 2>&1 &
  else
    /usr/bin/open "${1}" >> "${log_file}" 2>&1
  fi
}

# 什么包都没动就停：写结果、打开旧版（旧进程还没退的话只是把它带到前面），删掉自己
abort() {
  log "中止：${1}"
  write_result 'aborted' "${1}"
  launch_app "${current_app}"
  rm -f "$0"
  exit 1
}

# 等一个进程退出，最多 ${2} 秒；退了返回 0
wait_until_gone() {
  ticks_left=$((${2} * TICKS_PER_SECOND))
  while is_running "${1}"; do
    if [ "${ticks_left}" -le 0 ]; then
      return 1
    fi
    sleep "${TICK_SECONDS}"
    ticks_left=$((ticks_left - 1))
  done
  return 0
}

# 先 SIGTERM，${TERMINATE_WAIT_SECONDS} 秒后还在就 SIGKILL
terminate() {
  for terminated_pid in "$@"; do
    kill -TERM "${terminated_pid}" 2> /dev/null
  done
  for terminated_pid in "$@"; do
    if ! wait_until_gone "${terminated_pid}" "${TERMINATE_WAIT_SECONDS}"; then
      log "进程 ${terminated_pid} 没退，强制结束"
      kill -KILL "${terminated_pid}" 2> /dev/null
    fi
  done
}

# host.lock 还被占着就返回 0。放开 = 没有锁文件，或者锁里的进程不在，或者锁是这次开机以前写的
# （跟 host 自己判锁一样，apps/host/src/host-lock.ts 的 isLockOwnerRunning）。锁文件读不出进程号（正在写）算占着。
is_host_lock_held() {
  if [ ! -f "${host_lock}" ]; then
    return 1
  fi
  lock_text=$(cat "${host_lock}" 2> /dev/null) || return 0
  lock_pid=$(printf '%s' "${lock_text}" | sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p')
  lock_started=$(printf '%s' "${lock_text}" | sed -n 's/.*"startedAt":"\([^"]*\)".*/\1/p')
  if [ -z "${lock_pid}" ] || [ -z "${lock_started}" ]; then
    return 0
  fi
  if ! is_running "${lock_pid}"; then
    return 1
  fi
  lock_clock=${lock_started%%.*}
  lock_seconds=$(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${lock_clock%Z}" '+%s' 2> /dev/null) || return 0
  # 输出是「{ sec = 1765350000, usec = 123456 } Thu …」，只取 sec（usec 里也有 sec 这几个字母）
  boot_seconds=$(sysctl -n kern.boottime | sed -n 's/^{ sec = \([0-9][0-9]*\),.*/\1/p')
  if [ "${lock_seconds}" -lt $((boot_seconds - BOOT_TOLERANCE_SECONDS)) ]; then
    return 1
  fi
  return 0
}

wait_for_host_lock() {
  ticks_left=$((exit_wait_seconds * TICKS_PER_SECOND))
  while is_host_lock_held; do
    if [ "${ticks_left}" -le 0 ]; then
      return 1
    fi
    sleep "${TICK_SECONDS}"
    ticks_left=$((ticks_left - 1))
  done
  return 0
}

# 在跑当前包主程序的进程，一行一个「uid pid 种类」：主程序后面跟着 .js 的是以 Node 方式跑的 host、supervisor（node），
# 别的是界面主进程（window）。Helper 在 Frameworks 里，不在这个路径下
# 路径经环境变量交给 awk：写在 awk 的参数里的话，awk 自己的命令行里也有这个路径，会把自己认进去
programs_of_current_app() {
  ps -axww -o uid=,pid=,command= | SWAP_PROGRAM="${main_program}" awk '
    {
      program = ENVIRON["SWAP_PROGRAM"]
      at = index($0, program)
      if (at == 0) next
      rest = substr($0, at + length(program))
      next_char = substr(rest, 1, 1)
      if (next_char != "" && next_char != " ") next
      kind = (rest ~ /\.(js|mjs|cjs)( |$)/) ? "node" : "window"
      print $1, $2, kind
    }'
}

# 有别的窗口就打出原因；本账号残留的 host、supervisor 停掉
other_window_reason() {
  if [ -L "${singleton_lock}" ]; then
    lock_target=$(readlink "${singleton_lock}")
    singleton_pid=${lock_target##*-}
    if [ "${singleton_pid}" != "${old_pid}" ] && is_running "${singleton_pid}"; then
      echo "还有别的 ${executable_name} 窗口开着"
      return
    fi
  fi
  leftovers=''
  found_reason=''
  programs=$(programs_of_current_app)
  while read -r program_uid program_pid program_kind; do
    if [ -z "${program_pid}" ] || [ "${program_pid}" = "${old_pid}" ]; then
      continue
    fi
    if [ "${program_uid}" != "${my_uid}" ]; then
      found_reason="别的账号也在用 ${executable_name}"
    elif [ "${program_kind}" = 'window' ]; then
      found_reason="还有别的 ${executable_name} 窗口开着"
    else
      leftovers="${leftovers} ${program_pid}"
    fi
  done << EOF
${programs}
EOF
  if [ -n "${found_reason}" ]; then
    echo "${found_reason}"
    return
  fi
  if [ -n "${leftovers}" ]; then
    log "停掉残留的 host、supervisor：${leftovers}"
    # 不加引号：进程号按空格拆成多个参数
    terminate ${leftovers}
  fi
}

# 新版没起来时停掉它的进程（主程序、Helper、host、引擎都在这个包里）
stop_current_app() {
  stopped=$(ps -axww -o uid=,pid=,command= | SWAP_APP="${current_app}/Contents/" SWAP_UID="${my_uid}" \
    awk 'index($0, ENVIRON["SWAP_APP"]) > 0 && $1 == ENVIRON["SWAP_UID"] { print $2 }')
  if [ -n "${stopped}" ]; then
    # 不加引号：进程号按空格拆成多个参数
    terminate ${stopped}
  fi
}

# 挪到一个还没有东西的位置（父目录没有就建上）；目标已经有东西就不挪，返回 1
move_to_vacant() {
  if [ -e "${2}" ]; then
    log "不挪：${2} 已经有东西了"
    return 1
  fi
  mkdir -p "$(dirname "${2}")" && mv "${1}" "${2}" 2>> "${log_file}"
}

# 装新版时挪走了更旧的「上一个」，换不成就挪回来
restore_previous_dir() {
  if [ "${mode}" = 'install' ] && [ -d "${trash_dir}" ]; then
    rmdir "${previous_dir}" 2> /dev/null
    move_to_vacant "${trash_dir}" "${previous_dir}" || log "更旧的「上一个」没挪回来，还在 ${trash_dir}"
  fi
}

# 新版时限内没报起好：停掉它，照原样对调回去，打开旧版。旧版真回到原位才说「已回到」
roll_back() {
  log "${to_version} ${health_wait_seconds} 秒内没报告起好，换回 ${from_version}"
  stop_current_app
  if ! move_to_vacant "${current_app}" "${new_app}"; then
    # 回不到原处（比如 staging 被清掉又被占了）：挪进 trash（同一个卷，下次启动清掉），不能留在原位挡着旧版
    move_to_vacant "${current_app}" "${trash_dir}-failed" || log "没起来的 ${to_version} 挪不走，还在原位"
  fi
  if move_to_vacant "${previous_app}" "${current_app}"; then
    write_result 'rolled-back' "${to_version} 没能起来，已回到 ${from_version}"
  else
    log "退回失败：${from_version} 还在 ${previous_app}"
    write_result 'rolled-back' "${to_version} 没能起来，也没能换回 ${from_version}：它还在数据目录的 previous 里，照发版说明拖回「应用程序」"
  fi
  rm -f "${trial_file}"
  if [ -e "${current_app}" ]; then
    launch_app "${current_app}"
  fi
  rm -f "$0"
  exit 1
}

log "开始：${from_version} → ${to_version}"

# 1. 等旧进程退出
if ! wait_until_gone "${old_pid}" "${exit_wait_seconds}"; then
  abort "旧版 ${exit_wait_seconds} 秒还没退出"
fi
# 2. 等 host 和引擎停干净
if ! wait_for_host_lock; then
  abort "本机 host ${exit_wait_seconds} 秒还没停下"
fi
# 3. 还有别的窗口就不换
blocking_reason=$(other_window_reason)
if [ -n "${blocking_reason}" ]; then
  abort "${blocking_reason}"
fi

# 4. 试用中：挪包前一刻才写，前面中止时不留下假的「试用中」
if ! write_json "${trial_file}" "{\"mode\":\"${mode}\",\"version\":\"${to_version}\",\"previousVersion\":\"${from_version}\",\"startedAt\":\"$(now)\",\"relayPid\":$$}"; then
  # 写不下（比如磁盘满）：换上去新版也报不了起好，90 秒后白退回一次，不如不换
  rm -f "${trial_file}" "${trial_file}.writing"
  abort '试用中的记录写不进去（磁盘满了？）'
fi

# 5. 装新版时更旧的「上一个」整个改名挪走（同一个卷，一瞬间），新版打开以后再在后台删
if [ "${mode}" = 'install' ] && [ -d "${previous_dir}" ]; then
  if ! move_to_vacant "${previous_dir}" "${trash_dir}"; then
    rm -f "${trial_file}"
    abort '更旧的上一个版本挪不走'
  fi
fi
mkdir -p "${previous_dir}"

# 6. 当前包挪成「上一个」
if ! move_to_vacant "${current_app}" "${previous_app}"; then
  restore_previous_dir
  rm -f "${trial_file}"
  abort '当前版本挪不走（看日志里上一行的系统报错）'
fi
# 7. 新包放回原位
if ! move_to_vacant "${new_app}" "${current_app}"; then
  move_to_vacant "${previous_app}" "${current_app}" || log "当前版本没挪回来，还在 ${previous_app}"
  restore_previous_dir
  rm -f "${trial_file}"
  abort '新版本放不进去（看日志里上一行的系统报错）'
fi

# 8. 打开新版
rm -f "${healthy_marker}"
log "已换上 ${to_version}，打开它"
launch_app "${current_app}"
if [ "${mode}" = 'install' ] && [ -d "${trash_dir}" ]; then
  # 几百兆、上万个文件要删几秒，不卡在换包中间。这是删除进废纸篓的例外：维护者定的，旧版随时能从 GitHub 重下
  rm -rf "${trash_dir}" &
fi

# 9. 等起好标记
ticks_left=$((health_wait_seconds * TICKS_PER_SECOND))
while [ ! -e "${healthy_marker}" ]; do
  if [ "${ticks_left}" -le 0 ]; then
    roll_back
  fi
  sleep "${TICK_SECONDS}"
  ticks_left=$((ticks_left - 1))
done

log "${to_version} 报告起好了"
write_result 'installed' ''
rm -f "${trial_file}" "${healthy_marker}"
rm -f "$0"
exit 0
