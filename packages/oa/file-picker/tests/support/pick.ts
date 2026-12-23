/** The file picker driven the way a person who knows the path does it. */
import type { Page } from 'playwright'

/**
 * Go to a folder by typing its path, and choose it.
 * @param page - the window whose picker is open.
 * @param path - absolute path of the folder.
 */
export async function chooseByPath(page: Page, path: string): Promise<void> {
  const picker = page.locator('[data-oa-file-picker]')
  const search = picker.locator('label input')
  await search.fill(path)
  await search.press('Enter')
  await picker.locator('[data-oa-picker-target] b').getByText(path.slice(path.lastIndexOf('/') + 1), { exact: true }).waitFor()
  await picker.locator('[data-oa-picker-confirm]').click()
  await picker.waitFor({ state: 'detached' })
}
