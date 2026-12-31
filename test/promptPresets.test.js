import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatPromptPresets, parsePromptTemplates } from '../src/utils/promptPresets.js'

test('parsePromptTemplates imports multiple templates', () => {
  const raw = `
=== Enhance ===
[System]
  system text
[User]
  user text

=== Repair ===
[System]
fixer
[User]
repair scratches
`

  assert.deepEqual(parsePromptTemplates(raw), [
    { name: 'Enhance', systemPrompt: 'system text', userPrompt: 'user text' },
    { name: 'Repair', systemPrompt: 'fixer', userPrompt: 'repair scratches' },
  ])
})

test('parsePromptTemplates returns an empty array for invalid input', () => {
  assert.deepEqual(parsePromptTemplates('just some text'), [])
  assert.deepEqual(parsePromptTemplates(''), [])
})

test('formatPromptPresets exports the supported template format', () => {
  assert.equal(formatPromptPresets([{
    name: 'Default',
    systemPrompt: 'system',
    userPrompt: 'user',
  }]), '=== Default ===\n[System]\nsystem\n[User]\nuser')
})

test('parsePromptTemplates round-trips empty System and User prompts', () => {
  const exported = formatPromptPresets([{
    name: '默认文生图',
    systemPrompt: '',
    userPrompt: '',
  }])
  assert.deepEqual(parsePromptTemplates(exported), [
    { name: '默认文生图', systemPrompt: '', userPrompt: '' },
  ])
})

test('parsePromptTemplates supports CRLF, compact [System]/[User], and shorthand body', () => {
  const raw = '=== A ===\r\n[System]\r\n[User]\r\nhello world\r\n\r\n=== B ===\r\njust a prompt'
  assert.deepEqual(parsePromptTemplates(raw), [
    { name: 'A', systemPrompt: '', userPrompt: 'hello world' },
    { name: 'B', systemPrompt: '', userPrompt: 'just a prompt' },
  ])
})
