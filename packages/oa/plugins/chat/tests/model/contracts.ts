/** Compile-time boundaries shared by the five parts and replacement views. */
import type { methods, PluginStream, QueueSnapshot, TimelineWatch } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import type { ChatCalls, ChatViewModel, Draft, UploadedAttachment } from '../../src/client/model/index.ts'

export function checkTab(tab: ChatTabCommands, model: ChatViewModel, upload: UploadedAttachment) {
  const draft: Draft = {
    source: { kind: 'managed_directory' }, model: null, attachments: [upload],
    kept: [{ id: 'one', text: 'first', attachments: [upload], step: 'sent' }, { id: 'two', text: 'second', attachments: [], step: 'unsent' }],
  }
  // @ts-expect-error A transfer buffer must not enter a shared draft.
  draft.attachments = [{ ...upload, bytes: new Uint8Array() }]
  // @ts-expect-error A pending draft does not transfer ownership of the call to another window.
  draft.sending = true
  // @ts-expect-error A view cannot release the shared conversation.
  model.dispose()
  tab.readImage({ attachmentId: 'image' })
  tab.readImage({ row: 'epoch/42', attachmentId: 'image' })
  tab.readImage({ row: 'epoch/42', src: 'figure.png' })
  // @ts-expect-error The shell resolves the path.
  tab.readImage({ path: 'figure.png' })
  // @ts-expect-error A source without its reply cannot identify a reference.
  tab.readImage({ src: 'figure.png' })
  // @ts-expect-error An upload and a Markdown image are different references.
  tab.readImage({ row: 'epoch/42', attachmentId: 'image', src: 'figure.png' })
  // @ts-expect-error Only the host selects the base directory.
  tab.suggestDirectories({ query: 'project', cwd: '/' })
}

export function checkSubscriptions(api: ChatCalls, ids: typeof methods): void {
  const timeline: TimelineWatch = api.subscribe(ids.watch, [['agent']])
  const queue: PluginStream<QueueSnapshot> = api.subscribe(ids.watchQueue, ['agent'])
  // @ts-expect-error The event stream belongs to the shell.
  api.subscribe(ids.watchEvents, [['providers_snapshot_update']])
  // @ts-expect-error Directory lookup is only available through the bound tab.
  api.invoke(ids.suggestDirectories, [{ query: 'project' }])
  void timeline.release()
  void queue.release()
}
