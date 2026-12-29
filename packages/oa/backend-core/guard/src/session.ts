import { execFile } from 'node:child_process'
import type { Identity } from './process.ts'
import { GuardError } from './errors.ts'

// Darwin's ps omits the session ID. SYS_getsid (310) stays authoritative after reparenting or tty reuse.
const inspect = String.raw`
use strict;
use warnings;
my ($sid, $expected, $signal) = @ARGV;
$ENV{TZ} = 'UTC';
$ENV{LC_ALL} = 'C';
sub table {
  my (@selection) = @_;
  open my $ps, '-|', '/bin/ps', @selection, '-o', 'pid=,stat=,lstart=' or die 'ps';
  my %rows;
  while (<$ps>) {
    my ($pid, $state, @started) = split;
    next if $state =~ /^Z/;
    $rows{$pid} = join ' ', @started;
  }
  my $ok = close $ps;
  die 'ps' unless $ok || (@selection == 2 && !%rows && $? == 256);
  return %rows;
}
my %rows = table('-ax');
if (exists $rows{$sid} && $rows{$sid} ne $expected) { print 0; exit; }
my $count = 0;
for my $pid (keys %rows) {
  my $target = int($pid);
  next unless $target > 1 && syscall(310, $target) == $sid;
  ++$count;
  next unless $signal;
  my %verified = table('-p', $pid);
  next unless exists $verified{$pid} && $verified{$pid} eq $rows{$pid};
  next unless syscall(310, $target) == $sid;
  if (!kill($signal, $target)) { die 'signal' unless $!{ESRCH}; }
}
print $count;
`

export type SessionSignal = 'HUP' | 'TERM' | 'KILL'

/** Scan one shell's session, optionally signalling each freshly verified member individually. */
export function sessionSize(shell: Identity, signal?: SessionSignal): Promise<number> {
  if (!Number.isSafeInteger(shell.pid) || shell.pid <= 1 || !shell.started) throw new GuardError('无效的会话身份')
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/perl', ['-', String(shell.pid), shell.started, signal ?? ''], { env: {} }, (error, stdout) => {
      if (error || !/^\d+$/.test(stdout)) reject(new GuardError('无法检查终端会话'))
      else resolve(Number(stdout))
    })
    child.stdin!.on('error', reject)
    child.stdin!.end(inspect)
  })
}
