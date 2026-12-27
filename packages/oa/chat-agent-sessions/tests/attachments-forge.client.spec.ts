/** Search and paste share the same repository resources and removal decisions. */
import { expect, it, vi } from 'vitest'
import { ForgeLinks, searchForge } from '../src/client/attachments/forge.ts'
import { reviewAttachment } from '../src/client/attachments/review.ts'

const root = 'https://git.example/team/sub/project'
const draft = { hostId: 'host', cwd: 'project', remote: 'git@git.example:team/sub/project.git', text: '', attachments: [] }
const issue = {
  kind: 'issue', forge: 'gitlab', number: 4, title: 'Bug', url: root + '/-/issues/4',
  body: 'Example', labels: [], state: 'open', projectPath: 'team/sub/project',
}
const request = {
  ...issue, kind: 'change_request', number: 7, title: 'Fix', url: root + '/-/merge_requests/7',
  baseRefName: 'main', headRefName: 'fix',
}
type Search = Parameters<typeof searchForge>[0]['search']

function reply(...items: unknown[]) {
  return { items, error: null, authState: 'authenticated', requestId: 'search' }
}

it('preserves forge identity, project, branches, auth and search failures', async () => {
  const search = vi.fn<Search>().mockResolvedValueOnce(reply(null, { ...request, number: '7' }, request, issue))
  const result = await searchForge({ search }, draft.cwd, '  Fix  ', ['change_request', 'issue'])
  expect(search).toHaveBeenCalledWith({ cwd: draft.cwd, query: 'Fix', limit: 20, kinds: ['change_request', 'issue'] })
  expect(result.items).toEqual([
    {
      type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request',
      number: 7, url: request.url, title: 'Fix', body: 'Example', forge: 'gitlab',
      projectPath: issue.projectPath, baseRefName: 'main', headRefName: 'fix',
    },
    {
      type: 'forge_issue', mimeType: 'application/paseo-forge-issue', number: 4,
      url: issue.url, title: 'Bug', body: 'Example', forge: 'gitlab', projectPath: issue.projectPath,
    },
  ])
  const denied = { ...reply(), authState: 'unauthenticated', error: 'Sign in required' }
  search.mockResolvedValueOnce(denied)
  expect(await searchForge({ search }, draft.cwd, '4')).toEqual(denied)
})

it.each([
  ['git@ssh.github.com:team/project.git', 'github.com', 'pull', 'github'],
  ['git@gitlab.com:team/project.git', 'gitlab.com', '-/merge_requests', 'gitlab'],
  ['ssh://git@gitea.com/team/project.git', 'gitea.com', 'pulls', 'gitea'],
  ['https://codeberg.org/team/project', 'codeberg.org', 'pulls', 'codeberg'],
  ['ssh://git@forge.example:22/team/project.git', 'forge.example', 'pulls', 'forgejo'],
])('resolves links belonging to %s once in a draft', async (remote, host, route, forge) => {
  const url = `https://${host}/team/project/${route}/7`
  const text = `[${request.title}](${url}) ${url}/files?x=1. ${url}#review`
  const links = new ForgeLinks()
  const search = vi.fn<Search>().mockResolvedValue(reply({ ...request, forge, url }))
  const result = await links.resolve({ ...draft, remote, text }, { search })
  expect(result.additions).toMatchObject([{ type: 'forge_change_request', forge, number: 7 }])
  expect(search).toHaveBeenCalledExactlyOnceWith({ cwd: draft.cwd, query: '7', limit: 20 })
})

it('ignores other repositories, incompatible cloud routes, invalid numbers and malformed paths', async () => {
  const search = vi.fn<Search>()
  const text = [
    root + '/-/issues/0', root + '/-/issues/7x', root + '/-/issues/%gg',
    'https://git.example/other/project/-/issues/4', 'https://else.example/team/sub/project/-/issues/4',
  ].join(' ')
  const links = new ForgeLinks()
  await links.resolve({ ...draft, text }, { search })
  await links.resolve({ ...draft, remote: 'git@github.com:team/project', text: 'https://github.com/team/project/pulls/7' }, { search })
  expect(search).not.toHaveBeenCalled()
})

it('keeps link order across out-of-order replies and respects a removal even if the lookup is still running', async () => {
  const links = new ForgeLinks()
  const delayed = Promise.withResolvers<ReturnType<typeof reply>>()
  const search = vi.fn<Search>().mockReturnValueOnce(delayed.promise).mockResolvedValue(reply(issue))
  const source = { ...draft, text: request.url + ' ' + issue.url }
  const pending = links.resolve(source, { search })
  delayed.resolve(reply(request))
  const { additions } = await pending
  expect(additions.map(item => item.number)).toEqual([7, 4])
  const [first, second] = additions
  if (!first || !second) throw new Error('Expected two linked items')
  search.mockResolvedValueOnce(reply(request))
  const repeated = links.resolve({ ...source, attachments: [second] }, { search })
  links.remove(first)
  expect((await repeated).additions).toEqual([])
  expect((await links.resolve({ ...source }, { search })).additions.map(item => item.number)).toEqual([4])
  expect(search.mock.calls.map(([input]) => input.query)).toEqual(['7', '4', '7', '4'])
})

it('discards stale responses after editing the text or switching workspaces', async () => {
  const links = new ForgeLinks()
  const search = vi.fn<Search>().mockResolvedValue(reply(issue))
  const source = { ...draft, text: issue.url }
  const pending = links.resolve(source, { search })
  await links.resolve(draft, { search })
  expect((await pending).additions).toEqual([])
  expect((await links.resolve({ ...source, cwd: 'other' }, { search })).additions).toEqual([])
  expect(search).toHaveBeenCalledTimes(1)
})

it('reports a failed lookup without hiding another link that resolved', async () => {
  const links = new ForgeLinks()
  const error = new Error('unavailable')
  const search = vi.fn<Search>().mockRejectedValueOnce(error).mockResolvedValueOnce(reply(issue))
  const result = await links.resolve({ ...draft, text: request.url + ' ' + issue.url }, { search })
  expect(result.additions.map(item => item.number)).toEqual([4])
  expect(result.problems).toEqual([error])
})

const comment = { kind: 'comment', url: request.url + '#note', author: 'Reviewer', age: '2h', body: '  Fix this  ' } as const

it('attaches one inline comment with the full source and thread location', () => {
  const location = { path: 'src/a.ts', startLine: 2, line: 5, isResolved: false, isOutdated: true, threadId: 'discussion' }
  expect(reviewAttachment(request, { ...comment, location })).toEqual({
    type: 'text', mimeType: 'text/plain', title: 'Reviewer',
    text: [
      'GitLab merge request comment', 'Merge request: !7 Fix', 'Merge request URL: ' + request.url,
      'URL: ' + comment.url, 'Author: Reviewer', 'Created: 2h',
      'Location: src/a.ts:2-5 · unresolved · outdated · thread discussion', '', 'Fix this',
    ].join('\n'),
  })
})

it('retains a changes-requested review with no body but does not substitute the whole request for missing items', () => {
  expect(reviewAttachment(request, null)).toBeNull()
  expect(reviewAttachment(request, { ...comment, body: ' ' })).toBeNull()
  const review = { ...comment, kind: 'review', body: '', reviewState: 'changes_requested' } as const
  expect(reviewAttachment(request, review)?.text).toContain('State: changes_requested\nCreated: 2h')
})

it('includes failure output, annotated lines, job logs and truncation in a single check attachment', () => {
  const check = {
    kind: 'check', name: 'Tests', url: request.url + '/checks', status: 'failure', providerLabel: 'CI',
    details: {
      checkRunId: 10, name: 'Tests', detailsUrl: root + '/jobs', conclusion: 'failure',
      output: { title: 'Suite', summary: 'One failed', text: 'Expected 3' },
      annotations: [{ path: 'a.ts', startLine: 3, endLine: 4, annotationLevel: 'failure', message: 'Mismatch' }],
      failedJobs: [{ jobId: 2, name: 'unit', status: 'failed', logTail: 'a\nb', logTruncated: true }],
      truncated: true,
    },
  } as const
  const details = { ...check.details, annotations: [...check.details.annotations], failedJobs: [...check.details.failedJobs] }
  expect(reviewAttachment(request, { ...check, details, status: 'success' })).toBeNull()
  expect(reviewAttachment(request, { ...check, details })?.text).toBe([
    'CI merge request check', 'Merge request: !7 Fix', 'Merge request URL: ' + request.url,
    'Check: Tests', 'Status: failure', 'Conclusion: failure', 'Check URL: ' + check.url,
    'Details URL: ' + root + '/jobs', 'Output title: Suite', 'Output summary: One failed', 'Output text:', 'Expected 3',
    '', 'Annotations:', '- a.ts:3-4 failure: Mismatch', '', 'Failed jobs:', '- unit: failed',
    '  ```', '  a', '  b', '  ```', '  Log tail truncated to the latest capped lines.',
    '', 'Note: Check details were truncated by CI/API or local caps.',
  ].join('\n'))
})

it('reports a sign-in failure once while unrelated typing leaves the same links pending', async () => {
  const links = new ForgeLinks()
  const search = vi.fn<Search>().mockResolvedValue({ ...reply(), authState: 'unauthenticated' })
  const source = { ...draft, text: issue.url }
  expect((await links.resolve(source, { search })).problems).toEqual([{ authState: 'unauthenticated', error: null }])
  for (let i = 0; i < 10; i++) {
    expect(await links.resolve({ ...source, text: issue.url + ' ' + String(i) }, { search })).toEqual({ additions: [], problems: [] })
  }
  expect(search).toHaveBeenCalledTimes(1)
  await links.resolve(source, null)
  await links.resolve(source, { search })
  expect(search).toHaveBeenCalledTimes(2)
})

it('does not invalidate a pending lookup on a keystroke outside the link', async () => {
  const links = new ForgeLinks()
  const delayed = Promise.withResolvers<ReturnType<typeof reply>>()
  const search = vi.fn<Search>().mockReturnValue(delayed.promise)
  const pending = links.resolve({ ...draft, text: issue.url }, { search })
  expect(await links.resolve({ ...draft, text: issue.url + ' please' }, { search })).toEqual({ additions: [], problems: [] })
  delayed.resolve(reply(issue))
  expect((await pending).additions).toMatchObject([{ type: 'forge_issue', number: 4 }])
  expect(search).toHaveBeenCalledTimes(1)
})

it.each(['，看看', '。', '！', '？', '、', '；', '：', '）', '】', '》', '」', '”', '’'])('recognizes a link followed by %s', async (suffix) => {
  const links = new ForgeLinks()
  const remote = 'git@github.com:team/project.git'
  const url = 'https://github.com/team/project/pull/7'
  const search = vi.fn<Search>().mockResolvedValue(reply({ ...request, forge: 'github', url }))
  const result = await links.resolve({ ...draft, remote, text: url + suffix }, { search })
  expect(result.additions).toMatchObject([{ number: 7, forge: 'github' }])
})

it('does not use a different number returned by the same search', async () => {
  const links = new ForgeLinks()
  const search = vi.fn<Search>().mockResolvedValue(reply({ ...issue, number: 40 }))
  expect((await links.resolve({ ...draft, text: issue.url }, { search })).additions).toEqual([])
})

it('uses GitHub pull request wording and numbering for a review', () => {
  const github = { forge: 'github', number: 9, title: 'Fix', url: 'https://github.com/team/project/pull/9' }
  const review = { ...comment, kind: 'review', reviewState: 'approved', url: github.url + '#review' } as const
  expect(reviewAttachment(github, review)?.text).toBe([
    'GitHub pull request review', 'Pull request: #9 Fix', 'Pull request URL: ' + github.url,
    'URL: ' + review.url, 'Author: Reviewer', 'State: approved', 'Created: 2h', '', 'Fix this',
  ].join('\n'))
})
