import { test, expect } from '@playwright/test'

test.describe('i18n language switching', () => {
  test('auto-detects English browser locale and renders translated defaults', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-US' })
    const page = await context.newPage()
    await page.goto('/')

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText('Batch AI Image Processing & Creation')).toBeVisible()
    await expect(page.getByText('API Settings')).toBeVisible()
    await expect(page.getByText('Prompt Settings')).toBeVisible()
    await expect(page.getByText('Default Workspace')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select prompt preset' })).toContainText('Default Img2Img')
    await expect(page.getByTestId('lang-toggle')).toHaveText('中')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(overflow).toBe(false)

    // Verify OpenAI preset bar stays single-row at 1440px desktop viewport (default & with Mild pill)
    await page.setViewportSize({ width: 1440, height: 900 })
    const paramBar = page.locator('.param-bar')
    await paramBar.getByRole('button', { name: 'OpenAI', exact: true }).click()
    await expect(paramBar.getByRole('button', { name: 'L', exact: true })).toHaveAttribute('title', 'Low quality')
    await expect(paramBar.getByRole('button', { name: 'M', exact: true })).toHaveAttribute('title', 'Medium quality')
    await expect(paramBar.getByRole('button', { name: 'H', exact: true })).toHaveAttribute('title', 'High quality')
    await expect(paramBar.getByRole('button', { name: 'XH', exact: true })).toHaveAttribute('title', 'Extra High quality (xhigh)')
    await expect(paramBar.getByRole('button', { name: 'Max', exact: true })).toHaveAttribute('title', 'Max quality')
    const paramBarBox = await paramBar.boundingBox()
    expect(paramBarBox.height).toBeLessThanOrEqual(56)

    // Enable Low moderation -> compact "Mild" pill, still single-row
    await paramBar.getByRole('button', { name: 'More', exact: true }).click()
    await paramBar.getByRole('button', { name: 'Low (low)', exact: true }).click()
    await paramBar.getByRole('button', { name: 'Mild', exact: true }).click() // close popover
    const paramBarBoxWithMild = await paramBar.boundingBox()
    expect(paramBarBoxWithMild.height).toBeLessThanOrEqual(56)

    const headerOverflow = await page.evaluate(() => {
      const header = document.querySelector('.header-inner')
      return header ? header.scrollWidth > header.clientWidth : false
    })
    expect(headerOverflow).toBe(false)

    await context.close()
  })

  test('toggles between Chinese and English and persists across reload', async ({ page }) => {
    await page.goto('/')

    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByText('API 设置')).toBeVisible()
    await expect(page.getByTestId('lang-toggle')).toHaveText('EN')

    await page.getByTestId('lang-toggle').click()

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText('API Settings')).toBeVisible()
    await expect(page.getByText('Default Workspace')).toBeVisible()
    await expect(page.getByTestId('lang-toggle')).toHaveText('中')

    await page.reload()

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText('API Settings')).toBeVisible()
    await expect(page.getByText('Batch AI Image Processing & Creation')).toBeVisible()

    // Toggle back to Chinese
    await page.getByTestId('lang-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.getByText('API 设置')).toBeVisible()
  })
})
