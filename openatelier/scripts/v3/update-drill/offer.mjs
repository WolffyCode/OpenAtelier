import assert from 'node:assert/strict'

/** Verify the visible title separately from the size nested inside its status element. */
export async function verifyOffer(card, version, bytes, notes) {
  assert.equal(await card.getAttribute('data-oa-update'), 'available')
  const heading = card.getByRole('status')
  assert.ok(await heading.isVisible())
  const title = await heading.evaluate(node => Array.from(node.childNodes)
    .filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join('').trim())
  assert.equal(title, '新版本 ' + version)
  assert.equal(await heading.locator('small').innerText(), Math.max(1, Math.round(bytes / 1_000_000)) + ' MB')
  assert.deepEqual(await card.locator('li ul > li').allInnerTexts(), notes.split('\n').map(line => line.slice(2)))
  const action = card.getByRole('button', { name: '下载', exact: true })
  assert.ok(await action.isVisible() && await action.isEnabled())
}
