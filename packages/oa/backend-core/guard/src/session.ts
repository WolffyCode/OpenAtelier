import { execFile } from 'node:child_process'
import { GuardError } from './errors.ts'

/** Unix microseconds, not the second-resolution timestamps printed by ps. */
export interface SessionLeader {
  pid: number
  started: number
  confirmedAt: number
}
export type SessionSignal = 'HUP' | 'TERM' | 'KILL'

// Darwin SYS_proc_info / PROC_INFO_CALL_PIDINFO / PROC_PIDTBSDINFO, and SYS_getsid.
// proc_bsdinfo has a 136-byte layout on macOS arm64. Never act on a short or mismatched reply.
const inspect = String.raw`
use strict;
use warnings;
use Time::HiRes qw(gettimeofday);
sub info {
  my ($pid) = @_;
  my $bytes = "\0" x 136;
  return unless syscall(336, 2, $pid, 3, 0, $bytes, 136) == 136;
  my ($status, $id, $parent, $sec, $usec) = unpack('x4Lx4LLx100QQ', $bytes);
  return if $id != $pid || $status == 5;
  return ($sec * 1000000 + $usec, $parent);
}
sub now {
  my ($sec, $usec) = gettimeofday();
  return $sec * 1000000 + $usec;
}
my ($mode, @params) = @ARGV;
if ($mode eq 'leaders') {
  for my $pid (@params) {
    my $p = int($pid);
    my $at = now();
    my ($start, $parent) = info($p);
    next unless $start && syscall(310, $p) == $p;
    print "$p $start $at $parent\n";
  }
  exit;
}
my ($sid, $expected, $confirmed, $signal) = @params;
my $leader = int($sid);
my ($birth) = info($leader);
if (defined $birth && ($birth != $expected || syscall(310, $leader) != $leader)) { print 0; exit; }
open my $ps, '-|', '/bin/ps', '-axo', 'pid=' or die 'ps';
my %members;
my $witness = defined $birth;
while (<$ps>) {
  my $pid = int($_);
  next unless $pid > 1 && syscall(310, $pid) == $leader;
  my ($start) = info($pid);
  next unless $start;
  $members{$pid} = $start;
  $witness = 1 if $start <= $confirmed;
}
close $ps or die 'ps';
if ($mode eq 'recover' && !$witness) { print 0; exit; }
if ($signal) {
  for my $pid (keys %members) {
    my $target = int($pid);
    my ($start) = info($target);
    next unless $start && $start == $members{$pid};
    next unless syscall(310, $target) == $leader;
    if (!kill($signal, $target)) { die 'signal' unless $!{ESRCH} || $!{EPERM}; }
  }
}
print scalar keys %members;
`

function run(params: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/perl', ['-', ...params], { env: {} }, (error, stdout) => {
      if (error) reject(new GuardError('无法检查终端会话'))
      else resolve(stdout)
    })
    child.stdin!.on('error', reject)
    child.stdin!.end(inspect)
  })
}

/** Verify all locally spawned leaders in one asynchronous kernel probe. */
export async function sessionLeaders(pids: number[]) {
  const verified = new Map<number, SessionLeader>()
  if (!pids.length) return verified
  const result = await run(['leaders', ...pids.map(String)])
  for (const line of result.trim().split('\n')) {
    const [pid, started, confirmedAt, parent] = line.split(' ').map(Number)
    if (pid && started && confirmedAt && parent === process.pid) verified.set(pid, { pid, started, confirmedAt })
  }
  return verified
}

/** Require evidence of session continuity before the first recovery signal, not for later children born during teardown. */
export async function sessionSize(shell: SessionLeader, signal?: SessionSignal, recover = false) {
  if (!Number.isSafeInteger(shell.pid) || shell.pid <= 1 || !Number.isSafeInteger(shell.started)) throw new GuardError('无效的会话身份')
  const result = await run([recover ? 'recover' : 'scan', String(shell.pid), String(shell.started), String(shell.confirmedAt), signal ?? ''])
  if (!/^\d+$/.test(result)) throw new GuardError('无法读取会话进程数')
  return Number(result)
}
