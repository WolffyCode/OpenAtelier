/**
 * The Host half as the browser half meets it over the connection, with real folders and a folder for a trash: what a
 * call throws comes back as a failure, and what a stream throws is thrown to its reader.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { RemoteFailure, RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@openatelier/component-files/remote'
import { vi } from 'vitest'
import type { FileChangesRemote } from '../../src/client/disk.ts'
import type { TransferRequest } from '../../src/types.ts'
import { hostChanges } from './host-changes.mjs'

async function answered<Value>(done: Promise<Value>): Promise<RemoteResult<Value>> {
  try {
    return { ok: true, value: await done }
  } catch (error) {
    return { ok: false, error: error as RemoteFailure }
  }
}

/** The changes over a trash of the test's own. @param trash - its folder. @returns the Host half as the browser has it. */
export function realChanges(trash: string) {
  const changes = hostChanges(trash)
  return {
    create: vi.fn<FileChangesRemote['create']>(request => answered(changes.create(request))),
    transfer: vi.fn((request: TransferRequest, signal: AbortSignal) => changes.transfer(request, signal) as never) as FileChangesRemote['transfer'],
    contents: vi.fn<FileChangesRemote['contents']>(place => answered(changes.contents(place))),
    writePicture: vi.fn<FileChangesRemote['writePicture']>(request => answered(changes.writePicture(request))),
    // Nothing goes on a clipboard here; what was offered is in the calls.
    offer: vi.fn<FileChangesRemote['offer']>(() => Promise.resolve({ ok: true, value: undefined })),
    trash: vi.fn<FileChangesRemote['trash']>(places => answered(changes.trash(places))),
    restore: vi.fn<FileChangesRemote['restore']>(receipts => answered(changes.restore(receipts))),
  }
}

/** What a folder holds, as a tree has it listed. @param folder - its path. @returns the entries by name. */
export function listed(folder: string) {
  return readdirSync(folder, { withFileTypes: true })
    .map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' as const : 'file' as const, path: join(folder, entry.name) }))
    .toSorted((first, second) => first.name < second.name ? -1 : 1)
}
