/** Replace a launch document before any card can create more browser history entries. */
import { BackendError, publicError } from '@openatelier/contracts-backend'
import { connectBackend } from '@openatelier/frontend-backend-client'

const failure = 'oa:login'

function launchError(code: string) {
  switch (code) {
    case 'oa:error.unauthorized':
    case 'oa:error.forbidden':
    case 'oa:error.rejected':
    case 'oa:error.timeout':
    case 'oa:error.invalid':
    case 'oa:error.offline':
    case 'oa:error.unavailable':
      return new BackendError(code)
    default:
      return new BackendError('oa:error.internal')
  }
}

/** @returns The page negotiation, or undefined while replacing a consumed launch document. */
export function beginSession() {
  const hadFragment = Boolean(location.hash)
  const error = new URLSearchParams(location.search).get(failure)
  if (!hadFragment && error) {
    const url = new URL(location.href)
    url.searchParams.delete(failure)
    history.replaceState(null, '', url)
    return Promise.reject(launchError(error))
  }

  const opening = connectBackend()
  if (!hadFragment || location.hash) return opening

  // The client removed the fragment. Chromium still retains the original userTypedURL
  // until a cross-document replacement, even after a reload.
  const clean = new URL(location.href)
  void opening.then(client => {
    client.close()
    location.replace(clean.href)
  }, reason => {
    clean.searchParams.set(failure, publicError(reason).code)
    location.replace(clean.href)
  })
}
