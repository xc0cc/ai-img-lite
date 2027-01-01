import { expect, test } from '@playwright/test'

test('adds custom providers with independent API keys and models', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: /ai-img-lite/ })).toBeVisible()
  await expect(page.getByText('API 设置')).toBeVisible()

  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.getByRole('button', { name: '+ 添加服务' }).click()
  await page.getByPlaceholder('例如：公司代理').fill('本地服务')
  await page.getByPlaceholder('https://api.example.com').fill('http://127.0.0.1:11434')
  await page.locator('.add-provider-box input[placeholder="sk-..."]').fill('sk-local-test-key')
  await page.getByRole('button', { name: '确认添加' }).click()

  await page.getByPlaceholder('例如：gpt-image-2').fill('local-image-model')
  await page.getByPlaceholder('显示名称（可选）').fill('本地绘图')
  await page.getByRole('button', { name: '添加模型' }).click()
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  await expect(page.getByText('生产环境默认只允许 HTTPS API')).toBeVisible()
  const modelSelect = page.locator('.form-group').filter({ hasText: '模型' }).locator('select')
  await expect(modelSelect).toHaveValue('local-image-model')
})

test('fetches, searches, and adds remote models inside catalog modal', async ({ page }) => {
  await page.route('**/v1/models', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      data: [
        { id: 'fetched-image-model' },
        { id: 'other-text-model' },
      ],
    }),
  }))
  await page.goto('/')

  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.getByRole('button', { name: '获取模型列表' }).click()
  await expect(page.getByText('获取到 2 个模型')).toBeVisible()

  await page.getByPlaceholder('搜索模型 ID...').fill('fetched')
  await expect(page.locator('.remote-model-row')).toHaveCount(1)
  await page.locator('.remote-model-row').getByRole('button', { name: '添加' }).click()
  await expect(page.locator('.remote-model-row').getByRole('button', { name: '已添加' })).toBeVisible()

  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()
  await expect(page.locator('option[value="fetched-image-model"]')).toHaveCount(1)
})

test('switches between image editing and text-to-image modes', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByText('拖放图片到这里')).toBeVisible()
  await page.getByRole('tab', { name: /文生图/ }).click()

  await expect(page.locator('.input-panel')).toHaveCount(0)
  await expect(page.getByText('填写提示词并点击右上角「开始生成」后，结果会显示在这里')).toBeVisible()
  await expect(page.getByRole('spinbutton', { name: '生成数量' })).toHaveValue('1')
  const ratio32 = page.getByRole('region', { name: '图片参数' }).getByRole('button', { name: '3:2' })
  await ratio32.click()
  await expect(ratio32).toHaveClass(/active/)
  await expect(page.locator('.results-panel.is-generate')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始生成 (1 张图片)' })).toBeEnabled()
})

const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('guards empty provider Base URL on edit, tests connection, and hides progress bar after completion', async ({ page }) => {
  await page.route('**/v1/models', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [{ id: 'gpt-image-2' }] }),
  }))
  await page.route('**/v1/images/generations', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [{ b64_json: TINY_PNG_BASE64 }] }),
  }))

  await page.goto('/')

  // 编辑服务商清空 Base URL 应通过 Toast 拦截并还原原地址
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  const urlInput = page.locator('.provider-fields input[placeholder="https://api.example.com"]')
  const originalUrl = await urlInput.inputValue()
  await urlInput.fill('')
  await urlInput.dispatchEvent('change')
  await expect(page.locator('.toast-item').first()).toContainText('HTTP/HTTPS Base URL')
  await expect(urlInput).toHaveValue(originalUrl)

  await page.locator('.key-field input[placeholder="sk-..."]').fill('sk-test-e2e-key')
  await page.getByRole('button', { name: '测试连接' }).click()
  await expect(page.locator('.connection-test-banner')).toContainText('连接正常')
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  // 文生图完成后进度条自动收起，点击结果可打开并关闭预览
  await page.getByRole('tab', { name: /文生图/ }).click()
  await page.getByPlaceholder('描述主体、环境、构图、光线、色彩与风格...').fill('a calm lake')
  await page.getByRole('button', { name: '开始生成 (1 张图片)' }).click()

  await expect(page.locator('.results-header .count-pill')).toHaveText('1/1')
  await expect(page.locator('.progress-panel')).toHaveCount(0)

  await page.locator('.results-panel .gallery-thumb-wrap.clickable').first().click()
  await expect(page.locator('.lightbox-dialog')).toBeVisible()
  await page.getByRole('button', { name: '关闭' }).click()
  await expect(page.locator('.lightbox-dialog')).toHaveCount(0)
})

test('supports preset rename, retry-all-failed, lightbox compare, and send-back-to-edit', async ({ page }) => {
  let editCalls = 0
  await page.route('**/v1/images/edits', route => {
    editCalls++
    if (editCalls === 2) {
      return route.fulfill({ status: 500, contentType: 'text/plain', body: 'server error' })
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ b64_json: TINY_PNG_BASE64 }] }),
    })
  })

  await page.goto('/')

  // 预设重命名（在提示词预设管理弹窗内完成）
  await page.locator('.prompt-panel').getByRole('button', { name: '管理', exact: true }).click()
  await page.locator('.preset-nav-list').getByRole('button', { name: /默认图生图/ }).click()
  await page.getByRole('button', { name: '关闭提示词预设管理' }).click()
  await page.getByRole('button', { name: '另存为' }).click()
  await page.locator('.feedback-dialog input').fill('人像初稿')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('.prompt-panel').getByRole('button', { name: '管理', exact: true }).click()
  await page.locator('.rename-row input').fill('人像精修')
  await page.getByRole('button', { name: '保存名称' }).click()
  await page.getByRole('button', { name: '关闭提示词预设管理' }).click()
  await expect(page.getByLabel('选择提示词预设')).toHaveValue('人像精修')

  // 配置 Key 并关闭重试以避免干扰故意失败
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.locator('.key-field input[placeholder="sk-..."]').fill('sk-test-key')
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()
  await page.getByRole('button', { name: /高级/ }).click()
  await page.locator('.switch-control').click()

  // 上传 2 张图片并处理（第 1 张成功、第 2 张失败）
  const tinyBuffer = Buffer.from(TINY_PNG_BASE64, 'base64')
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: tinyBuffer },
    { name: 'second.png', mimeType: 'image/png', buffer: tinyBuffer },
  ])
  await page.getByRole('button', { name: '开始处理 (2 张图片)' }).click()

  await expect(page.locator('.results-header .count-pill')).toHaveText('1/2')
  await expect(page.getByRole('button', { name: '重试失败 (1)' })).toBeVisible()

  // 筛选仅看失败，再一键重试失败
  await page.getByRole('button', { name: '失败 (1)', exact: true }).click()
  await expect(page.locator('.gallery .gallery-item.error')).toHaveCount(1)
  await page.getByRole('button', { name: '重试失败 (1)', exact: true }).click()
  await page.getByRole('button', { name: '全部 (2)', exact: true }).click()
  await expect(page.locator('.results-header .count-pill')).toHaveText('2/2')

  // 打开大图，键盘切到下一张、开启并排对比、送回待处理区
  await page.locator('.results-panel .gallery-thumb-wrap.clickable').first().click()
  await expect(page.locator('.lightbox-topbar .count-pill')).toHaveText('1 / 2')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.lightbox-topbar .count-pill')).toHaveText('2 / 2')
  await page.getByRole('button', { name: '并排对比' }).click()
  await expect(page.locator('.compare-grid')).toBeVisible()
  await page.getByRole('button', { name: '送回继续编辑' }).click()
  await expect(page.locator('.lightbox-dialog')).toHaveCount(0)
  await expect(page.locator('.gallery-header .count-pill')).toHaveText('3')
})

test('supports generation concurrency setting, selective ZIP count, and clipboard paste upload', async ({ page }) => {
  await page.route('**/v1/images/generations', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [{ b64_json: TINY_PNG_BASE64 }] }),
  }))

  await page.goto('/')
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.locator('.key-field input[placeholder="sk-..."]').fill('sk-test-key')
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  // 文生图开放并发设置并生成 2 张
  await page.getByRole('tab', { name: /文生图/ }).click()
  await page.getByRole('button', { name: /高级/ }).click()
  await expect(page.getByLabel('并发数')).toHaveValue('9')
  await page.getByLabel('并发数').fill('6')
  await page.getByRole('spinbutton', { name: '生成数量' }).fill('2')
  await page.getByPlaceholder('描述主体、环境、构图、光线、色彩与风格...').fill('two lanterns')
  await page.getByRole('button', { name: '开始生成 (2 张图片)' }).click()

  await expect(page.locator('.results-header .count-pill')).toHaveText('2/2')

  // 勾选 1 张成功结果，打包按钮变为「打包已选 (1)」
  await page.locator('.select-check').first().click()
  await expect(page.getByRole('button', { name: '打包已选 (1)' })).toBeVisible()

  // 在文生图模式粘贴剪贴板图片，自动切回图生图并加入待处理列表
  await page.evaluate((b64) => {
    const raw = atob(b64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    const file = new File([bytes], 'clip.png', { type: 'image/png' })
    const dt = new DataTransfer()
    dt.items.add(file)
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.dispatchEvent(event)
  }, TINY_PNG_BASE64)

  await expect(page.getByRole('tab', { name: /图生图/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.gallery-header .count-pill')).toHaveText('1')
  // 图生图与文生图结果互相独立
  await expect(page.locator('.results-header .count-pill')).toHaveText('0')
  await page.getByRole('tab', { name: /文生图/ }).click()
  await expect(page.locator('.results-header .count-pill')).toHaveText('2/2')
})

test('shows persistent empty result and log panels and accepts global page drop', async ({ page }) => {
  await page.goto('/')

  // 初始状态下处理结果和请求记录应常驻可见
  await expect(page.locator('.results-panel')).toBeVisible()
  await expect(page.locator('.results-header .count-pill')).toHaveText('0')
  await expect(page.getByRole('button', { name: '全部 (0)', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '成功 (0)', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '失败 (0)', exact: true })).toBeVisible()
  await expect(page.locator('.results-empty')).toBeVisible()
  await expect(page.locator('.log-panel')).toBeVisible()
  await expect(page.locator('.log-empty-hint')).toHaveText('暂无请求记录')

  const inputHeightBefore = (await page.locator('.input-panel').boundingBox()).height

  // 拖放图片到页面空白处（非上传区）也能加入队列且不重复添加
  await page.evaluate((b64) => {
    const raw = atob(b64)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    const file = new File([bytes], 'dropped.png', { type: 'image/png' })
    const dt = new DataTransfer()
    dt.items.add(file)
    const target = document.querySelector('.main') || document.body
    target.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, TINY_PNG_BASE64)

  await expect(page.locator('.gallery-header .count-pill')).toHaveText('1')
  await expect(page.locator('.global-drop-overlay')).toHaveCount(0)

  const inputHeightAfter = (await page.locator('.input-panel').boundingBox()).height
  expect(Math.abs(inputHeightAfter - inputHeightBefore)).toBeLessThanOrEqual(1)
})

test('remembers imageParamPreset per model across model and mode switches', async ({ page }) => {
  await page.goto('/')

  // 添加第二个模型
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.getByPlaceholder('例如：gpt-image-2').fill('gemini-image')
  await page.getByRole('button', { name: '添加模型' }).click()
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  const modelSelect = page.locator('.form-group').filter({ hasText: '模型' }).locator('select')
  const openaiBtn = page.getByRole('button', { name: 'OpenAI', exact: true })
  const googleBtn = page.getByRole('button', { name: 'Google', exact: true })

  // 模型 1 选择 OpenAI，模型 2 选择 Google
  await modelSelect.selectOption('gpt-image-2')
  await openaiBtn.click()
  await expect(openaiBtn).toHaveClass(/active/)

  await modelSelect.selectOption('gemini-image')
  await googleBtn.click()
  await expect(googleBtn).toHaveClass(/active/)

  // 切回模型 1 应恢复 OpenAI
  await modelSelect.selectOption('gpt-image-2')
  await expect(openaiBtn).toHaveClass(/active/)

  // 切换到文生图再切模型 2 应恢复 Google
  await page.getByRole('tab', { name: /文生图/ }).click()
  await modelSelect.selectOption('gemini-image')
  await expect(googleBtn).toHaveClass(/active/)
})

test('locks custom prompt preset against editing and deletion while keeping default unlocked', async ({ page }) => {
  await page.goto('/')

  const textarea = page.locator('.form-group-user textarea')
  const presetSelect = page.getByLabel('选择提示词预设')

  // 默认预设不显示锁定按钮且可编辑
  await expect(page.locator('.btn-lock')).toHaveCount(0)
  await expect(textarea).not.toHaveAttribute('readonly', '')

  // 另存为自定义预设并锁定
  await page.getByRole('button', { name: '另存为' }).click()
  await page.locator('.feedback-dialog input').fill('商业精修')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(presetSelect).toHaveValue('商业精修')

  await page.locator('.btn-lock').click()
  await expect(page.locator('.btn-lock')).toContainText('已锁定')
  await expect(textarea).toHaveAttribute('readonly', '')
  await page.locator('.prompt-panel').getByRole('button', { name: '管理', exact: true }).click()
  await expect(page.locator('.rename-row input')).toBeDisabled()
  await expect(page.getByRole('button', { name: '删除预设' })).toBeDisabled()
  await page.getByRole('button', { name: '关闭提示词预设管理' }).click()

  // 切回默认预设不锁且可编辑
  await presetSelect.selectOption('默认图生图')
  await expect(page.locator('.btn-lock')).toHaveCount(0)
  await expect(textarea).not.toHaveAttribute('readonly', '')

  // 切回自定义预设并解锁
  await presetSelect.selectOption('商业精修')
  await expect(textarea).toHaveAttribute('readonly', '')
  await page.locator('.btn-lock').click()
  await expect(page.locator('.btn-lock')).toContainText('锁定')
  await expect(textarea).not.toHaveAttribute('readonly', '')
})

test('supports local cache toggle with reload recovery, prompt history, log clear, and lightbox prompt copy', async ({ page }) => {
  await page.route('**/v1/images/generations', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: [{ b64_json: TINY_PNG_BASE64 }] }),
  }))

  await page.goto('/')

  // 本地缓存默认关闭
  const cacheBtn = page.locator('.btn-cache')
  await expect(cacheBtn).not.toHaveClass(/active/)

  // 开启本地缓存
  await cacheBtn.click()
  await page.locator('.cache-switch').click()
  await expect(cacheBtn).toHaveClass(/active/)
  await page.keyboard.press('Escape')

  // 配置 Key 并文生图 1 张
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await page.locator('.key-field input[placeholder="sk-..."]').fill('sk-test-cache-key')
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  await page.getByRole('tab', { name: /文生图/ }).click()
  await page.getByPlaceholder('描述主体、环境、构图、光线、色彩与风格...').fill('moonlit forest wolf')
  await page.getByRole('button', { name: '开始生成 (1 张图片)' }).click()
  await expect(page.locator('.results-header .count-pill')).toHaveText('1/1')

  // 大图左下角显示提示词和复制按钮
  await page.locator('.results-panel .gallery-thumb-wrap.clickable').first().click()
  await expect(page.locator('.lightbox-prompt-text')).toHaveText('moonlit forest wolf')
  await expect(page.getByRole('button', { name: '复制提示词' })).toBeVisible()
  await page.getByRole('button', { name: '关闭' }).click()

  // 刷新页面后应恢复文生图结果、请求记录和提示词历史
  await page.reload()
  await expect(page.locator('.results-header .count-pill')).toHaveText('1/1')
  await expect(page.locator('.log-panel .count-pill')).toHaveText('1')
  await page.getByRole('button', { name: /历史/ }).click()
  await expect(page.locator('.history-item-text')).toContainText('moonlit forest wolf')
  await page.getByRole('button', { name: '关闭', exact: true }).click()

  // 清空请求记录
  await page.locator('.log-clear-btn').click()
  await expect(page.locator('.log-empty-hint')).toHaveText('暂无请求记录')

  // 关闭缓存开关不误删已有数据，再手动清空全部缓存
  await cacheBtn.click()
  await page.locator('.cache-switch').click()
  await expect(page.locator('.results-header .count-pill')).toHaveText('1/1')
  await page.getByRole('button', { name: '清空全部本地缓存' }).click()
  await page.getByRole('button', { name: '清空', exact: true }).click()
  await expect(page.locator('.results-header .count-pill')).toHaveText('0')
})

test('manages prompt presets inside modal with add, rename, lock, delete, and plain-text import/export', async ({ page }) => {
  await page.goto('/')

  // 打开提示词预设管理弹窗，API 弹窗的导入/导出按钮已移除
  await page.locator('.panel', { hasText: 'API 设置' }).getByRole('button', { name: '管理', exact: true }).click()
  await expect(page.getByRole('button', { name: '导出', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '导入', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '关闭服务与模型管理' }).click()

  await page.locator('.prompt-panel').getByRole('button', { name: '管理', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '提示词预设管理' })).toBeVisible()

  // 新建预设
  await page.getByRole('button', { name: '+ 新建预设' }).click()
  await page.getByPlaceholder('例如：人像精修 / 电影感风景').fill('胶片人像')
  await page.locator('.detail-textarea').fill('film grain portrait')
  await page.getByRole('button', { name: '确认新建' }).click()
  await expect(page.locator('.preset-nav-list')).toContainText('胶片人像')

  // 重命名
  await page.locator('.rename-row input').fill('复古胶片')
  await page.getByRole('button', { name: '保存名称' }).click()
  await expect(page.locator('.preset-nav-list')).toContainText('复古胶片')

  // 纯文本导入模板
  await page.getByRole('button', { name: '导入模板' }).click()
  await page.locator('.io-textarea').fill('=== 海报风 ===\nbold typography poster')
  await page.getByRole('button', { name: '合并导入' }).click()
  await expect(page.locator('.preset-nav-list')).toContainText('海报风')

  // 删除海报风后回退到默认图生图，再切回复古胶片
  await page.getByRole('button', { name: '删除预设' }).click()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.locator('.preset-nav-list')).not.toContainText('海报风')

  await page.getByRole('button', { name: '关闭提示词预设管理' }).click()
  await expect(page.getByLabel('选择提示词预设')).toHaveValue('默认图生图')
  await page.getByLabel('选择提示词预设').selectOption('复古胶片')
  await expect(page.getByLabel('选择提示词预设')).toHaveValue('复古胶片')
})

test('migrates API, prompts, and preferences via unified Data menu with merge and overwrite', async ({ page }) => {
  await page.goto('/')

  // 打开顶部「数据」→「配置迁移」→「导入配置」
  await page.locator('.btn-cache').click()
  await page.getByRole('tab', { name: '配置迁移' }).click()
  await page.getByRole('button', { name: '导入配置' }).click()
  await page.getByRole('button', { name: '粘贴 JSON' }).click()

  const payload = JSON.stringify({
    app: 'image-processor',
    version: 1,
    sections: {
      apiProviders: {
        activeProviderId: 'relay-1',
        providers: [
          {
            id: 'relay-1',
            name: 'RelayTest',
            url: 'https://relay.example.com',
            apiKey: 'sk-relay-test',
            selectedModelId: 'gpt-image-2.5',
            models: [{ id: 'gpt-image-2.5', name: 'gpt-image-2.5', apiMode: 'images' }],
          },
        ],
      },
      apiParams: {
        concurrency: 5,
      },
      prompts: [
        { name: '迁移预设', mode: 'edit', systemPrompt: '', userPrompt: 'migrated prompt', locked: true },
      ],
      preferences: {
        darkMode: true,
        mode: 'edit',
        modeOrder: 'generate-first',
      },
    },
  })

  await page.locator('.mig-textarea').fill(payload)
  await page.getByRole('button', { name: '解析内容' }).click()
  await expect(page.locator('.mig-preview')).toContainText('1 服务商 · 1 模型 · 含 Key')
  await page.getByRole('button', { name: '确认导入' }).click()

  // 立即生效且刷新后持久化
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByLabel('选择提示词预设')).toContainText('迁移预设')
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByLabel('选择提示词预设')).toContainText('迁移预设')
})
