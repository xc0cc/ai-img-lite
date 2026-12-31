export function formatPromptPresets(presets) {
  return presets.map(p => {
    return `=== ${p.name} ===\n[System]\n${p.systemPrompt}\n[User]\n${p.userPrompt}`
  }).join('\n\n')
}

export function parsePromptTemplates(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/^\s*\n/, '')
  if (!text.trim()) return []

  const blocks = text.split(/\n(?====?[ \t]+.+?[ \t]+===?[ \t]*(?:\n|$))/)
  const imported = []

  for (const rawBlock of blocks) {
    const block = rawBlock.replace(/\n+$/, '')
    const fullMatch = block.match(
      /^===?[ \t]+(.+?)[ \t]+===?[ \t]*\n\[System\][ \t]*\n(?:([\s\S]*?)\n)?\[User\][ \t]*(?:\n([\s\S]*))?$/
    )
    if (fullMatch) {
      imported.push({
        name: fullMatch[1].trim(),
        systemPrompt: (fullMatch[2] || '').trim(),
        userPrompt: (fullMatch[3] || '').trim(),
      })
      continue
    }

    const userOnlyMatch = block.match(
      /^===?[ \t]+(.+?)[ \t]+===?[ \t]*\n\[User\][ \t]*(?:\n([\s\S]*))?$/
    )
    if (userOnlyMatch) {
      imported.push({
        name: userOnlyMatch[1].trim(),
        systemPrompt: '',
        userPrompt: (userOnlyMatch[2] || '').trim(),
      })
      continue
    }

    const shortMatch = block.match(
      /^===?[ \t]+(.+?)[ \t]+===?[ \t]*(?:\n([\s\S]*))?$/
    )
    if (shortMatch) {
      const body = (shortMatch[2] || '').trim()
      if (/^\[System\](?:\s|$)/.test(body)) continue
      imported.push({
        name: shortMatch[1].trim(),
        systemPrompt: '',
        userPrompt: body,
      })
    }
  }

  return imported
}
