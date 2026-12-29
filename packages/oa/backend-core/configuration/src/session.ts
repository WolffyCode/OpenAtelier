import { execFile } from 'node:child_process'

// Darwin getsid(2). Interactive shells can put every job in a separate process group.
// The original leader has already been reaped. A new leader with that PID is never ours.
const cleanup = String.raw`
use strict;
use warnings;
die 'unsupported system' unless $^O eq 'darwin';
my $sid = int(shift);
my $empty = 0;
while ($empty < 2) {
  open my $ps, '-|', '/bin/ps', '-axo', 'pid=,stat=' or die 'ps';
  my @members;
  while (<$ps>) {
    next unless /^\s*(\d+)\s+(\S+)/ && $2 !~ /^Z/;
    my $pid = int($1);
    push @members, $pid if $pid > 1 && syscall(310, $pid) == $sid;
  }
  close $ps or die 'ps';
  $empty = @members ? 0 : $empty + 1;
  for my $pid (@members) {
    next unless syscall(310, $pid) == $sid;
    exit if syscall(310, $sid) == $sid;
    if (!kill('KILL', $pid)) { die 'kill' unless $!{ESRCH}; }
  }
}
`

export function closeFailedSession(pid: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/perl', ['-e', cleanup, String(pid)], { env: {} }, (error) => {
      if (error) reject(new Error('无法清理登录会话'))
      else resolve()
    })
  })
}
