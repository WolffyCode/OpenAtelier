import { describe, expect, it } from 'vitest'
import { changeRequestOf } from '../src/client/cards/merge-request/address.ts'

const pull = 'https://github.com/octo/demo/pull/218'
const merge = 'https://git.example.com/group/sub/app/-/merge_requests/12'

describe('the change request of a command', () => {
  it.each([
    ['a new pull request', 'gh pr create --fill', `Creating pull request for topic into main in octo/demo\n\n${pull}\n`, pull],
    ['one that was there already', 'gh pr create --fill', `a pull request for branch "topic" into branch "main" already exists:\n${pull}`, pull],
    ['a push before the creation', 'git push -u origin topic && gh pr create -f', `remote: Create a pull request for 'topic' on GitHub by visiting:\nremote:      https://github.com/octo/demo/pull/new/topic\n${pull}`, pull],
    ['a shell of its own', '/bin/zsh -lc "cd app && GH_HOST=github.com gh pr create --fill"', pull, pull],
    ['the first command of a shell', 'bash -lc \'gh pr create --fill\'', pull, pull],
    ['a new merge request', 'glab mr create --fill --yes', `!12 Filter rows (topic)\n ${merge}\n`, merge],
    ['the one it views', 'gh pr view 218', `title:\tFilter\nurl:\t${pull}\n--\nFollows\n${pull.replace('218', '9')}`, pull],
    ['the one its address names', `gh pr merge ${pull} --squash`, '', pull],
    ['JSON', 'gh pr view 218 --json title,url', `{"title":"Filter","url":"${pull}"}`, pull],
    ['GitLab JSON', 'glab mr view 12 --output json', `{"web_url":"${merge}"}`, merge],
    ['a comment', 'gh pr comment 218 --body "see https://github.com/octo/demo/pull/9 first"', `${pull}#issuecomment-1`, pull],
    ['a push to an open merge request', 'git -C app push', `remote: View merge request for topic:\nremote:   ${merge}\n`, merge],
  ])('is found for %s', (_case, command, output, expected) => {
    expect(changeRequestOf(command, output)).toBe(expected)
  })

  it.each([
    ['a list', 'gh pr list --json url', `[{"url":"${pull}"}]`],
    ['an offer to open one', 'git push -u origin topic', 'remote:      https://github.com/octo/demo/pull/new/topic'],
    ['a search that mentions the command', 'grep -rn "gh pr create" docs', `docs/a.md:3: ${pull}`],
    ['another command', 'cat notes.md', pull],
    ['an address inside a sentence', 'gh pr checks 218', `see ${pull} for more`],
    ['an address with a password', 'gh pr create -f', 'https://me:secret@github.com/octo/demo/pull/218'],
  ])('is not guessed from %s', (_case, command, output) => {
    expect(changeRequestOf(command, output)).toBeUndefined()
  })
})
