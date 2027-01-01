<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { confirmDialog, notify, promptDialog } from '../composables/useFeedback.js'
import { copyTextToClipboard } from '../utils/clipboard.js'
import { formatPromptPresets, parsePromptTemplates } from '../utils/promptPresets.js'
import { displayPresetName, t } from '../i18n/index.js'

const STORAGE_KEY = 'image-processor-prompt-presets'

const props = defineProps({
  mode: { type: String, default: 'edit' },
  history: { type: Array, default: () => [] },
})

const emit = defineEmits(['clear-history', 'draft-change'])

const LEGACY_DEFAULT_SYSTEMS = new Set([
  'You are an image editing assistant. When the user provides an image, process it according to their instructions and return the edited image.',
  'You are an image generation assistant. Create a high-quality image that follows the user description accurately.',
])

const defaultPresets = {
  edit: {
    name: '默认图生图',
    mode: 'edit',
    systemPrompt: '',
    userPrompt: 'Please enhance this image.',
    locked: false,
  },
  generate: {
    name: '默认文生图',
    mode: 'generate',
    systemPrompt: '',
    userPrompt: '',
    locked: false,
  },
}

function normalizePreset(p) {
  const mode = p.mode === 'generate' ? 'generate' : 'edit'
  const sys = (p.systemPrompt || '').trim()
  const user = (p.userPrompt || '').trim()
  const mergedUser = sys && !LEGACY_DEFAULT_SYSTEMS.has(sys)
    ? [sys, user].filter(Boolean).join('\n\n')
    : (p.userPrompt || '')
  const isDefault = p.name === defaultPresets[mode]?.name
  return {
    ...p,
    mode,
    systemPrompt: '',
    userPrompt: mergedUser,
    locked: isDefault ? false : Boolean(p.locked),
  }
}

function loadPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.length) {
        const normalized = arr.map(normalizePreset)
        for (const m of ['edit', 'generate']) {
          if (!normalized.some(p => p.mode === m)) normalized.push({ ...defaultPresets[m] })
        }
        return normalized
      }
    }
  } catch { /* ignore */ }
  return [{ ...defaultPresets.edit }, { ...defaultPresets.generate }]
}

const presets = ref(loadPresets())
const availablePresets = computed(() => presets.value.filter(p => p.mode === props.mode))
const activeName = ref(availablePresets.value[0]?.name || defaultPresets[props.mode].name)
const isDefaultActive = computed(() => activeName.value === defaultPresets[props.mode].name)
const isLocked = computed(() => !isDefaultActive.value && Boolean(getActive()?.locked))

const prompts = ref({ ...getActive() })

function getActive() {
  const p = availablePresets.value.find(p => p.name === activeName.value)
  return p || availablePresets.value[0] || defaultPresets[props.mode]
}

function isPresetDefault(preset) {
  if (!preset) return false
  return preset.name === defaultPresets[preset.mode]?.name
}

function toggleLock() {
  if (isDefaultActive.value) return
  const p = presets.value.find(p => p.name === activeName.value && p.mode === props.mode)
  if (!p) return
  p.locked = !p.locked
  flushPersist()
  if (p.locked) {
    notify.info(t('prompt.lockedMsg', { name: displayPresetName(p.name, p.mode) }))
  } else {
    notify.info(t('prompt.unlockedMsg', { name: displayPresetName(p.name, p.mode) }))
  }
}

function createDefaultDraft(m) {
  const modeKey = m === 'generate' ? 'generate' : 'edit'
  const fallback = presets.value.find(p => p.mode === modeKey) || defaultPresets[modeKey]
  return {
    presetName: fallback.name,
    systemPrompt: fallback.systemPrompt || '',
    userPrompt: fallback.userPrompt || '',
  }
}

const drafts = ref({
  edit: createDefaultDraft('edit'),
  generate: createDefaultDraft('generate'),
})

function switchPreset() {
  const p = getActive()
  suppressSync = true
  prompts.value = { systemPrompt: p.systemPrompt, userPrompt: p.userPrompt }
  drafts.value[props.mode] = {
    presetName: p.name,
    systemPrompt: p.systemPrompt || '',
    userPrompt: p.userPrompt || '',
  }
  suppressSync = false
  emit('draft-change')
}

function syncToDraft() {
  drafts.value[props.mode] = {
    presetName: activeName.value,
    systemPrompt: prompts.value.systemPrompt || '',
    userPrompt: prompts.value.userPrompt || '',
  }
  emit('draft-change')
}

function getDrafts() {
  return {
    edit: { ...drafts.value.edit },
    generate: { ...drafts.value.generate },
  }
}

function applyDrafts(nextDrafts) {
  suppressSync = true
  for (const m of ['edit', 'generate']) {
    const incoming = nextDrafts?.[m]
    const modeList = presets.value.filter(p => p.mode === m)
    const fallback = modeList[0] || defaultPresets[m]
    if (incoming && typeof incoming === 'object') {
      const presetName = modeList.some(p => p.name === incoming.presetName)
        ? incoming.presetName
        : fallback.name
      drafts.value[m] = {
        presetName,
        systemPrompt: typeof incoming.systemPrompt === 'string' ? incoming.systemPrompt : '',
        userPrompt: typeof incoming.userPrompt === 'string' ? incoming.userPrompt : (fallback.userPrompt || ''),
      }
    } else {
      drafts.value[m] = {
        presetName: fallback.name,
        systemPrompt: fallback.systemPrompt || '',
        userPrompt: fallback.userPrompt || '',
      }
    }
  }
  const activeDraft = drafts.value[props.mode]
  activeName.value = activeDraft.presetName
  prompts.value = { systemPrompt: activeDraft.systemPrompt, userPrompt: activeDraft.userPrompt }
  suppressSync = false
}

let persistTimer = null
function flushPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.value))
  } catch { /* ignore */ }
}

function persist() {
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = null
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.value))
    } catch { /* ignore */ }
  }, 300)
}

function onStorage(e) {
  if (e.key !== STORAGE_KEY || !e.newValue) return
  try {
    const arr = JSON.parse(e.newValue)
    if (!Array.isArray(arr) || !arr.length) return
    const normalized = arr.map(normalizePreset)
    for (const m of ['edit', 'generate']) {
      if (!normalized.some(p => p.mode === m)) normalized.push({ ...defaultPresets[m] })
    }
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    presets.value = normalized
    const currentModeList = presets.value.filter(p => p.mode === props.mode)
    if (!currentModeList.some(p => p.name === activeName.value)) {
      activeName.value = currentModeList[0]?.name || defaultPresets[props.mode].name
      drafts.value[props.mode].presetName = activeName.value
    }
    if (showCatalogModal.value) {
      const modeList = presets.value.filter(p => p.mode === catalogMode.value)
      if (!modeList.some(p => p.name === editingPresetName.value)) {
        editingPresetName.value = modeList[0]?.name || ''
        syncDraftName()
      }
    }
  } catch { /* ignore */ }
}

function getAllPresets() {
  return presets.value.map(p => ({ ...p }))
}

function replacePresets(nextList) {
  const normalized = (Array.isArray(nextList) ? nextList : []).map(normalizePreset)
  for (const m of ['edit', 'generate']) {
    if (!normalized.some(p => p.mode === m)) normalized.push({ ...defaultPresets[m] })
  }
  presets.value = normalized
  const currentModeList = presets.value.filter(p => p.mode === props.mode)
  if (!currentModeList.some(p => p.name === activeName.value)) {
    activeName.value = currentModeList[0]?.name || defaultPresets[props.mode].name
    drafts.value[props.mode].presetName = activeName.value
  }
  if (showCatalogModal.value) {
    const modeList = presets.value.filter(p => p.mode === catalogMode.value)
    if (!modeList.some(p => p.name === editingPresetName.value)) {
      editingPresetName.value = modeList[0]?.name || ''
      syncDraftName()
    }
  }
  flushPersist()
}

function setUserPrompt(text) {
  const nextText = String(text ?? '')
  suppressSync = true
  prompts.value = { ...prompts.value, userPrompt: nextText }
  drafts.value[props.mode] = {
    presetName: activeName.value,
    systemPrompt: prompts.value.systemPrompt || '',
    userPrompt: nextText,
  }
  suppressSync = false
  emit('draft-change')
}

defineExpose({ prompts, setUserPrompt, getAllPresets, replacePresets, getDrafts, applyDrafts })

let suppressSync = false

watch(() => props.mode, () => {
  const draft = drafts.value[props.mode] || createDefaultDraft(props.mode)
  const validName = availablePresets.value.some(p => p.name === draft.presetName)
    ? draft.presetName
    : (availablePresets.value[0]?.name || defaultPresets[props.mode].name)
  draft.presetName = validName
  suppressSync = true
  activeName.value = validName
  prompts.value = { systemPrompt: draft.systemPrompt || '', userPrompt: draft.userPrompt || '' }
  suppressSync = false
})

watch(prompts, () => {
  if (!suppressSync) syncToDraft()
}, { deep: true })

async function saveNew() {
  const name = await promptDialog({
    title: t('prompt.saveAsTitle'),
    placeholder: t('prompt.nameInputPlaceholder'),
    confirmText: t('common.save'),
  })
  if (!name || !name.trim()) return
  const trimmed = name.trim()
  if (presets.value.find(p => p.name === trimmed && p.mode === props.mode)) {
    notify.warning(t('prompt.nameExists'))
    return
  }
  presets.value.push({
    name: trimmed,
    mode: props.mode,
    systemPrompt: prompts.value.systemPrompt,
    userPrompt: prompts.value.userPrompt,
    locked: false,
  })
  activeName.value = trimmed
  drafts.value[props.mode].presetName = trimmed
  flushPersist()
  emit('draft-change')
  notify.success(t('prompt.savedMsg', { name: trimmed }))
}

// --- 提示词预设管理弹窗（与 API 服务与模型管理同款左右分栏） ---
const showCatalogModal = ref(false)
const catalogMode = ref('edit') // 'edit' | 'generate'
const rightPanelView = ref('detail') // 'detail' | 'add' | 'export' | 'import'
const editingPresetName = ref('')
const draftName = ref('')
const newPresetDraft = ref({ name: '', userPrompt: '' })
const exportText = ref('')
const importText = ref('')

const editPresetCount = computed(() => presets.value.filter(p => p.mode === 'edit').length)
const generatePresetCount = computed(() => presets.value.filter(p => p.mode === 'generate').length)
const catalogPresets = computed(() => presets.value.filter(p => p.mode === catalogMode.value))
const editingPreset = computed(() =>
  catalogPresets.value.find(p => p.name === editingPresetName.value) || catalogPresets.value[0] || null
)
const isEditingDefault = computed(() => isPresetDefault(editingPreset.value))
const isEditingLocked = computed(() => !isEditingDefault.value && Boolean(editingPreset.value?.locked))
const isEditingActiveInMain = computed(() =>
  Boolean(editingPreset.value)
  && catalogMode.value === props.mode
  && editingPreset.value.name === activeName.value
)

function syncDraftName() {
  draftName.value = editingPreset.value?.name || ''
}

function openCatalog() {
  catalogMode.value = props.mode
  editingPresetName.value = activeName.value
  if (!catalogPresets.value.some(p => p.name === editingPresetName.value)) {
    editingPresetName.value = catalogPresets.value[0]?.name || ''
  }
  syncDraftName()
  rightPanelView.value = 'detail'
  showCatalogModal.value = true
}

function closeCatalog() {
  flushPersist()
  showCatalogModal.value = false
  rightPanelView.value = 'detail'
}

function switchCatalogMode(nextMode) {
  if (catalogMode.value === nextMode && rightPanelView.value !== 'export') return
  catalogMode.value = nextMode
  const list = presets.value.filter(p => p.mode === nextMode)
  if (nextMode === props.mode && list.some(p => p.name === activeName.value)) {
    editingPresetName.value = activeName.value
  } else {
    editingPresetName.value = list[0]?.name || ''
  }
  syncDraftName()
  if (rightPanelView.value === 'export') {
    exportText.value = formatPromptPresets(list)
  } else {
    rightPanelView.value = 'detail'
  }
}

function selectCatalogPreset(name) {
  editingPresetName.value = name
  syncDraftName()
  rightPanelView.value = 'detail'
}

function openAddPreset() {
  newPresetDraft.value = { name: '', userPrompt: '' }
  rightPanelView.value = 'add'
}

function confirmAddPreset() {
  const trimmed = newPresetDraft.value.name.trim()
  if (!trimmed) {
    notify.warning(t('prompt.enterNameWarning'))
    return
  }
  if (presets.value.some(p => p.name === trimmed && p.mode === catalogMode.value)) {
    notify.warning(t('prompt.nameExists'))
    return
  }
  presets.value.push({
    name: trimmed,
    mode: catalogMode.value,
    systemPrompt: '',
    userPrompt: newPresetDraft.value.userPrompt,
    locked: false,
  })
  editingPresetName.value = trimmed
  syncDraftName()
  if (catalogMode.value === props.mode) {
    activeName.value = trimmed
    switchPreset()
  }
  rightPanelView.value = 'detail'
  flushPersist()
  notify.success(t('prompt.createdMsg', { name: trimmed }))
}

function saveCatalogRename() {
  const current = editingPreset.value
  if (!current || isEditingDefault.value || isEditingLocked.value) return
  const trimmed = draftName.value.trim()
  if (!trimmed) {
    notify.warning(t('prompt.nameEmptyWarning'))
    draftName.value = current.name
    return
  }
  if (trimmed === current.name) return
  if (presets.value.some(p => p.name === trimmed && p.mode === catalogMode.value)) {
    notify.warning(t('prompt.nameExists'))
    draftName.value = current.name
    return
  }
  const wasActive = catalogMode.value === props.mode && activeName.value === current.name
  current.name = trimmed
  editingPresetName.value = trimmed
  if (wasActive) activeName.value = trimmed
  flushPersist()
  notify.success(t('prompt.renamedMsg', { name: trimmed }))
}

function onCatalogPromptInput() {
  const current = editingPreset.value
  if (!current || isEditingLocked.value) return
  if (catalogMode.value === props.mode && activeName.value === current.name) {
    suppressSync = true
    prompts.value = { systemPrompt: current.systemPrompt, userPrompt: current.userPrompt }
    suppressSync = false
  }
  persist()
}

function toggleCatalogLock() {
  const current = editingPreset.value
  if (!current || isEditingDefault.value) return
  current.locked = !current.locked
  flushPersist()
  const displayName = displayPresetName(current.name, current.mode)
  notify.info(current.locked ? t('prompt.lockedMsg', { name: displayName }) : t('prompt.unlockedMsg', { name: displayName }))
}

function applyEditingAsActive() {
  const current = editingPreset.value
  if (!current || catalogMode.value !== props.mode) return
  activeName.value = current.name
  switchPreset()
  notify.success(t('prompt.switchedMsg', { name: displayPresetName(current.name, current.mode) }))
}

async function resetCatalogPreset() {
  const current = editingPreset.value
  if (!current || isEditingLocked.value) return
  const ok = await confirmDialog({
    title: t('prompt.restoreTitle'),
    message: t('prompt.restoreMsg', { name: displayPresetName(current.name, current.mode) }),
    confirmText: t('prompt.restoreDefault'),
  })
  if (!ok) return
  current.systemPrompt = defaultPresets[catalogMode.value].systemPrompt
  current.userPrompt = defaultPresets[catalogMode.value].userPrompt
  if (catalogMode.value === props.mode && activeName.value === current.name) {
    suppressSync = true
    prompts.value = { systemPrompt: current.systemPrompt, userPrompt: current.userPrompt }
    suppressSync = false
  }
  flushPersist()
  notify.info(t('prompt.restoredMsg'))
}

async function deleteCatalogPreset() {
  const current = editingPreset.value
  if (!current || isEditingDefault.value || isEditingLocked.value) return
  if (catalogPresets.value.length <= 1) {
    notify.warning(t('prompt.keepOneWarning'))
    return
  }
  const ok = await confirmDialog({
    title: t('prompt.deleteTitle'),
    message: t('prompt.deleteMsg', { name: displayPresetName(current.name, current.mode) }),
    confirmText: t('common.delete'),
    danger: true,
  })
  if (!ok) return
  const deletedName = current.name
  presets.value = presets.value.filter(p => !(p.name === deletedName && p.mode === catalogMode.value))
  const remaining = presets.value.filter(p => p.mode === catalogMode.value)
  editingPresetName.value = remaining[0]?.name || ''
  syncDraftName()
  if (catalogMode.value === props.mode && activeName.value === deletedName) {
    activeName.value = remaining[0]?.name || defaultPresets[props.mode].name
    drafts.value[props.mode].presetName = activeName.value
    emit('draft-change')
  }
  flushPersist()
  notify.info(t('prompt.deletedMsg', { name: deletedName }))
}

function openExportView() {
  exportText.value = formatPromptPresets(catalogPresets.value)
  rightPanelView.value = 'export'
}

function openImportView() {
  importText.value = ''
  rightPanelView.value = 'import'
}

async function copyExport() {
  try {
    await copyTextToClipboard(exportText.value)
    notify.success(t('prompt.copiedTemplate'))
  } catch {
    notify.error(t('prompt.copyTemplateFailed'))
  }
}

function doImport() {
  const raw = importText.value.trim()
  if (!raw) { notify.warning(t('prompt.pasteTemplateWarning')); return }
  const imported = parsePromptTemplates(raw)
  if (!imported.length) { notify.error(t('prompt.noValidTemplate')); return }

  let added = 0; let skipped = 0; let lastAddedName = ''
  for (const p of imported) {
    if (presets.value.find(e => e.name === p.name && e.mode === catalogMode.value)) { skipped++; continue }
    presets.value.push(normalizePreset({ ...p, mode: catalogMode.value }))
    lastAddedName = p.name
    added++
  }
  flushPersist()
  if (added && lastAddedName) {
    editingPresetName.value = lastAddedName
    syncDraftName()
    if (catalogMode.value === props.mode) {
      activeName.value = lastAddedName
      switchPreset()
    }
    rightPanelView.value = 'detail'
  }
  if (added) {
    notify.success(skipped ? t('prompt.importedMsgWithSkip', { added, skipped }) : t('prompt.importedMsg', { added }))
  } else {
    notify.warning(t('prompt.allDuplicatesWarning'))
  }
}

// --- 历史记录 ---
const showHistory = ref(false)
const modeHistory = computed(() => props.history.filter(entry => entry.mode === props.mode))

function formatHistoryTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = n => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function applyHistoryItem(entry) {
  if (!entry?.text) return
  let switchedName = ''
  if (isLocked.value) {
    const defaultName = defaultPresets[props.mode].name
    const fallback = availablePresets.value.find(p => p.name === defaultName && !p.locked)
      || availablePresets.value.find(p => !p.locked)
    if (!fallback) {
      notify.warning(t('prompt.allLockedHistoryWarning'))
      return
    }
    activeName.value = fallback.name
    switchedName = displayPresetName(fallback.name, fallback.mode)
    switchPreset()
  }
  prompts.value.userPrompt = entry.text
  showHistory.value = false
  notify.success(switchedName ? t('prompt.appliedHistorySwitched', { name: switchedName }) : t('prompt.appliedHistory'))
}

async function clearModeHistory() {
  if (!modeHistory.value.length) return
  const ok = await confirmDialog({
    title: t('prompt.clearHistoryTitle'),
    message: t('prompt.clearHistoryMsg'),
    confirmText: t('common.clear'),
    danger: true,
  })
  if (!ok) return
  emit('clear-history', props.mode)
  notify.info(t('prompt.clearedHistory'))
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    if (showHistory.value) showHistory.value = false
    else if (showCatalogModal.value) closeCatalog()
  }
}

watch(() => showCatalogModal.value || showHistory.value, (open) => {
  document.body.style.overflow = open ? 'hidden' : ''
})
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('storage', onStorage)
  window.addEventListener('pagehide', flushPersist)
  window.addEventListener('beforeunload', flushPersist)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('pagehide', flushPersist)
  window.removeEventListener('beforeunload', flushPersist)
  if (persistTimer) flushPersist()
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="panel prompt-panel">
    <div class="panel-heading-row">
      <h2>{{ t('prompt.heading') }}</h2>
      <div class="panel-heading-actions">
        <button
          v-if="!isDefaultActive"
          type="button"
          class="btn-lock"
          :class="{ locked: isLocked }"
          :aria-pressed="isLocked"
          :title="isLocked ? t('prompt.lockTitleLocked') : t('prompt.lockTitleUnlocked')"
          @click="toggleLock"
        >
          <svg v-if="isLocked" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 9.9-1" />
          </svg>
          <span>{{ isLocked ? t('prompt.locked') : t('prompt.lock') }}</span>
        </button>
        <button class="text-action" type="button" @click="openCatalog">{{ t('common.manage') }}</button>
        <button
          type="button"
          class="btn-history"
          :title="t('prompt.historyTitle')"
          @click="showHistory = true"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15.5 14" />
          </svg>
          <span>{{ t('prompt.historyBtn') }}</span>
          <span v-if="modeHistory.length" class="history-count">{{ modeHistory.length }}</span>
        </button>
      </div>
    </div>

    <div class="preset-bar">
      <select v-model="activeName" @change="switchPreset" :aria-label="t('prompt.selectAria')">
        <option v-for="p in availablePresets" :key="p.name" :value="p.name">{{ p.locked ? `🔒 ${displayPresetName(p.name, p.mode)}` : displayPresetName(p.name, p.mode) }}</option>
      </select>
      <button class="btn btn-small preset-save" type="button" @click="saveNew">{{ t('prompt.saveAs') }}</button>
    </div>

    <div class="form-group form-group-user">
      <label>{{ t('prompt.label') }}</label>
      <textarea
        v-model="prompts.userPrompt"
        rows="4"
        :readonly="isLocked"
        :class="{ 'is-locked': isLocked }"
        :placeholder="mode === 'generate' ? t('prompt.placeholderGenerate') : t('prompt.placeholderEdit')"
      ></textarea>
    </div>

    <!-- History Modal -->
    <div v-if="showHistory" class="modal-overlay" @click.self="showHistory = false">
      <div class="modal history-modal" role="dialog" aria-modal="true" :aria-label="t('prompt.historyModalTitle')">
        <div class="history-modal-head">
          <h3>{{ t('prompt.historyModalTitle') }}</h3>
          <button
            v-if="modeHistory.length"
            type="button"
            class="btn btn-clear history-clear-btn"
            @click="clearModeHistory"
          >{{ t('prompt.clearHistory') }}</button>
        </div>
        <div v-if="modeHistory.length" class="history-list">
          <div v-for="entry in modeHistory" :key="entry.id" class="history-item">
            <div class="history-item-body">
              <div class="history-item-meta">
                <span>{{ formatHistoryTime(entry.usedAt) }}</span>
                <span v-if="entry.model" class="history-model-tag">{{ entry.model }}</span>
              </div>
              <p class="history-item-text">{{ entry.text }}</p>
            </div>
            <button type="button" class="btn btn-small" @click="applyHistoryItem(entry)">{{ t('common.apply') }}</button>
          </div>
        </div>
        <p v-else class="history-empty">{{ t('prompt.historyEmpty') }}</p>
        <div class="modal-actions">
          <button class="btn btn-secondary" @click="showHistory = false">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>

    <!-- 提示词预设管理弹窗 -->
    <Teleport to="body">
      <div v-if="showCatalogModal" class="catalog-overlay" @click.self="closeCatalog">
        <div class="catalog-modal" role="dialog" aria-modal="true" :aria-label="t('prompt.catalogTitle')">
          <header class="catalog-header">
            <div>
              <p class="catalog-eyebrow">Prompt Preset Library</p>
              <h3>{{ t('prompt.catalogTitle') }}</h3>
            </div>
            <button class="modal-close" type="button" :aria-label="t('prompt.catalogCloseAria')" @click="closeCatalog">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </header>

          <div class="catalog-body">
            <!-- 左栏：模式切换 + 预设列表 -->
            <aside class="preset-sidebar">
              <div class="catalog-mode-tabs" role="tablist" :aria-label="t('prompt.modeTabsAria')">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="catalogMode === 'edit'"
                  class="catalog-mode-tab"
                  :class="{ active: catalogMode === 'edit' }"
                  @click="switchCatalogMode('edit')"
                >
                  {{ t('common.modeEdit') }} <span class="tab-count">{{ editPresetCount }}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="catalogMode === 'generate'"
                  class="catalog-mode-tab"
                  :class="{ active: catalogMode === 'generate' }"
                  @click="switchCatalogMode('generate')"
                >
                  {{ t('common.modeGenerate') }} <span class="tab-count">{{ generatePresetCount }}</span>
                </button>
              </div>

              <div class="preset-nav-list">
                <button
                  v-for="item in catalogPresets"
                  :key="`${item.mode}::${item.name}`"
                  type="button"
                  class="preset-nav-item"
                  :class="{ active: rightPanelView === 'detail' && editingPreset?.name === item.name }"
                  @click="selectCatalogPreset(item.name)"
                >
                  <span class="preset-nav-top">
                    <span class="preset-nav-name">{{ item.locked ? `🔒 ${displayPresetName(item.name, item.mode)}` : displayPresetName(item.name, item.mode) }}</span>
                    <span v-if="item.mode === mode && item.name === activeName" class="nav-active-badge">{{ t('common.inUse') }}</span>
                    <span v-else-if="isPresetDefault(item)" class="nav-default-badge">{{ t('common.default') }}</span>
                  </span>
                  <span class="preset-nav-preview">{{ (item.userPrompt || '').trim() || t('prompt.emptyPreview') }}</span>
                </button>
              </div>

              <button type="button" class="btn btn-secondary add-preset-trigger" @click="openAddPreset">
                {{ t('prompt.newPresetBtn') }}
              </button>
              <div class="io-action-row">
                <button
                  type="button"
                  class="btn btn-secondary btn-io"
                  :class="{ active: rightPanelView === 'export' }"
                  @click="openExportView"
                >
                  {{ t('prompt.exportTemplateBtn') }}
                </button>
                <button
                  type="button"
                  class="btn btn-secondary btn-io"
                  :class="{ active: rightPanelView === 'import' }"
                  @click="openImportView"
                >
                  {{ t('prompt.importTemplateBtn') }}
                </button>
              </div>
            </aside>

            <!-- 右栏：新建预设 -->
            <section v-if="rightPanelView === 'add'" class="preset-detail detail-card-box">
              <h4>{{ t('prompt.newPresetHeading', { mode: catalogMode === 'generate' ? t('common.modeGenerate') : t('common.modeEdit') }) }}</h4>
              <div class="form-group">
                <label>{{ t('prompt.presetNameLabel') }}</label>
                <input v-model="newPresetDraft.name" :placeholder="t('prompt.presetNamePlaceholder')" />
              </div>
              <div class="form-group detail-prompt-group">
                <label>{{ t('prompt.presetContentLabel') }}</label>
                <textarea
                  v-model="newPresetDraft.userPrompt"
                  class="detail-textarea"
                  rows="10"
                  :placeholder="catalogMode === 'generate' ? t('prompt.placeholderGenerate') : t('prompt.placeholderEdit')"
                ></textarea>
              </div>
              <div class="detail-form-actions">
                <button class="btn btn-primary" type="button" @click="confirmAddPreset">{{ t('prompt.confirmNewPreset') }}</button>
                <button class="btn btn-secondary" type="button" @click="rightPanelView = 'detail'">{{ t('common.cancel') }}</button>
              </div>
            </section>

            <!-- 右栏：纯文本导出模板 -->
            <section v-else-if="rightPanelView === 'export'" class="preset-detail">
              <div class="detail-header">
                <h4>{{ t('prompt.exportHeading', { mode: catalogMode === 'generate' ? t('common.modeGenerate') : t('common.modeEdit') }) }}</h4>
              </div>
              <div class="detail-card">
                <p class="card-section-sub">{{ t('prompt.exportSub') }}</p>
                <textarea class="io-textarea" readonly rows="12" :value="exportText"></textarea>
                <div class="detail-form-actions">
                  <button class="btn btn-primary" type="button" @click="copyExport">{{ t('prompt.copyAllBtn') }}</button>
                  <button class="btn btn-secondary" type="button" @click="rightPanelView = 'detail'">{{ t('common.back') }}</button>
                </div>
              </div>
            </section>

            <!-- 右栏：纯文本导入模板 -->
            <section v-else-if="rightPanelView === 'import'" class="preset-detail">
              <div class="detail-header">
                <h4>{{ t('prompt.importHeading', { mode: catalogMode === 'generate' ? t('common.modeGenerate') : t('common.modeEdit') }) }}</h4>
              </div>
              <div class="detail-card">
                <p class="card-section-sub">{{ t('prompt.importSubPrefix') }}<code>=== Name ===</code>{{ t('prompt.importSubMid') }}<code>[System]</code> / <code>[User]</code>{{ t('prompt.importSubSuffix') }}</p>
                <textarea
                  v-model="importText"
                  class="io-textarea"
                  rows="12"
                  :placeholder="t('prompt.importPlaceholder')"
                ></textarea>
                <div class="detail-form-actions">
                  <button class="btn btn-primary" type="button" @click="doImport">{{ t('prompt.mergeImportBtn') }}</button>
                  <button class="btn btn-secondary" type="button" @click="rightPanelView = 'detail'">{{ t('common.back') }}</button>
                </div>
              </div>
            </section>

            <!-- 右栏：编辑当前预设 -->
            <section v-else-if="editingPreset" class="preset-detail">
              <div class="detail-header">
                <div class="detail-title-group">
                  <h4>{{ displayPresetName(editingPreset.name, editingPreset.mode) }}</h4>
                  <span v-if="isEditingActiveInMain" class="active-tag">{{ t('common.activeInUse') }}</span>
                  <span v-else-if="isEditingDefault" class="default-tag">{{ t('prompt.defaultTag') }}</span>
                </div>
                <div class="detail-actions">
                  <button
                    v-if="catalogMode === mode && !isEditingActiveInMain"
                    class="btn btn-secondary"
                    type="button"
                    @click="applyEditingAsActive"
                  >
                    {{ t('prompt.setCurrent') }}
                  </button>
                  <button
                    v-if="!isEditingDefault"
                    class="btn btn-secondary"
                    :class="{ 'is-lock-on': isEditingLocked }"
                    type="button"
                    @click="toggleCatalogLock"
                  >
                    {{ isEditingLocked ? t('prompt.locked') : t('prompt.lock') }}
                  </button>
                  <button
                    v-if="isEditingDefault"
                    class="btn btn-secondary"
                    :disabled="isEditingLocked"
                    type="button"
                    @click="resetCatalogPreset"
                  >
                    {{ t('prompt.restoreDefault') }}
                  </button>
                  <button
                    v-else
                    class="btn btn-danger"
                    :disabled="catalogPresets.length <= 1 || isEditingLocked"
                    type="button"
                    @click="deleteCatalogPreset"
                  >
                    {{ t('prompt.deletePreset') }}
                  </button>
                </div>
              </div>

              <div class="detail-card detail-card-flex">
                <div class="form-group">
                  <label>{{ t('prompt.presetNameLabel') }}</label>
                  <div class="rename-row">
                    <input
                      v-if="isEditingDefault"
                      :value="displayPresetName(editingPreset.name, editingPreset.mode)"
                      disabled
                    />
                    <input
                      v-else
                      v-model="draftName"
                      :disabled="isEditingLocked"
                      :placeholder="t('prompt.nameInputPlaceholder')"
                      @keydown.enter.prevent="saveCatalogRename"
                    />
                    <button
                      v-if="!isEditingDefault"
                      class="btn btn-secondary"
                      type="button"
                      :disabled="isEditingLocked || draftName.trim() === editingPreset.name"
                      @click="saveCatalogRename"
                    >
                      {{ t('prompt.saveName') }}
                    </button>
                  </div>
                  <p v-if="isEditingDefault" class="form-hint">{{ t('prompt.defaultNameHint') }}</p>
                </div>

                <div class="form-group detail-prompt-group">
                  <label>{{ t('prompt.presetContentLabel') }}</label>
                  <textarea
                    v-model="editingPreset.userPrompt"
                    class="detail-textarea"
                    :readonly="isEditingLocked"
                    :class="{ 'is-locked': isEditingLocked }"
                    rows="11"
                    :placeholder="catalogMode === 'generate' ? t('prompt.placeholderGenerate') : t('prompt.placeholderEdit')"
                    @input="onCatalogPromptInput"
                  ></textarea>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.prompt-panel {
  flex: 1;
  min-height: 180px;
  display: flex;
  flex-direction: column;
}
.panel-heading-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 26px;
  margin-bottom: 9px;
  flex-shrink: 0;
}
.panel-heading-row h2 { margin-bottom: 0; }
.panel-heading-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.text-action {
  background: none;
  border: none;
  padding: 2px 4px;
  color: var(--accent);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  border-radius: 5px;
  transition: background 0.14s ease, color 0.14s ease;
}
.text-action:hover {
  background: var(--accent-soft);
}
.btn-lock,
.btn-history {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.btn-lock:hover,
.btn-history:hover {
  background: var(--bg-muted);
  color: var(--text-primary);
}
.btn-lock.locked {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.12);
  color: var(--warning);
}
.history-count {
  font-size: 0.66rem;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.preset-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  flex-shrink: 0;
}
.preset-bar select {
  flex: 1;
  min-width: 0;
  padding: 6px 28px 6px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background-color: var(--bg-subtle);
  background-image: var(--select-arrow);
  background-repeat: no-repeat;
  background-position: right 10px center;
  appearance: none;
  -webkit-appearance: none;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.84rem;
  cursor: pointer;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.preset-bar select:hover {
  border-color: var(--border-strong);
}
.preset-bar select:focus {
  outline: none;
  background-color: var(--bg-surface);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.preset-save {
  flex-shrink: 0;
  padding: 6px 11px;
  background: var(--accent-soft);
  color: var(--accent);
  border: 1px solid transparent;
}
.preset-save:hover {
  border-color: var(--accent);
}

.form-group-user {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  margin-bottom: 0;
}
.form-group-user textarea {
  flex: 1;
  min-height: 112px;
  resize: vertical;
  line-height: 1.5;
}
.is-locked {
  opacity: 0.72;
  cursor: not-allowed;
  background: var(--bg-muted) !important;
}

/* 历史弹窗 */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: 1000;
}
.modal {
  width: min(540px, 100%);
  max-height: 85vh;
  overflow-y: auto;
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-modal);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.history-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.history-modal-head h3 { font-size: 1rem; color: var(--text-primary); }
.history-clear-btn { padding: 5px 10px; font-size: 0.75rem; }
.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 55vh;
  overflow-y: auto;
}
.history-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
}
.history-item-body { flex: 1; min-width: 0; }
.history-item-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 4px;
}
.history-model-tag {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-muted);
  color: var(--text-secondary);
}
.history-item-text {
  font-size: 0.82rem;
  color: var(--text-primary);
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.history-empty {
  font-size: 0.84rem;
  color: var(--text-muted);
  text-align: center;
  padding: 24px 0;
}
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

/* 提示词预设管理弹窗（与服务与模型管理视觉统一） */
.catalog-overlay {
  position: fixed;
  inset: 0;
  z-index: 950;
  background: rgba(15, 23, 42, 0.56);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.catalog-modal {
  width: min(860px, 100%);
  height: min(640px, calc(100vh - 48px));
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-modal);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text-primary);
}
.catalog-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 22px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}
.catalog-eyebrow {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--accent);
  margin-bottom: 2px;
}
.catalog-header h3 { font-size: 1.08rem; color: var(--text-primary); }
.modal-close {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.modal-close:hover { background: var(--bg-muted); color: var(--text-primary); }

.catalog-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 248px 1fr;
  gap: 0;
}
.preset-sidebar {
  border-right: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}
.catalog-mode-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  flex-shrink: 0;
}
.catalog-mode-tab {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: background 0.14s ease, color 0.14s ease;
}
.catalog-mode-tab.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: var(--shadow-sm);
}
.tab-count {
  font-size: 0.68rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.catalog-mode-tab.active .tab-count { color: var(--accent); }

.preset-nav-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.preset-nav-item {
  width: 100%;
  text-align: left;
  padding: 10px 11px;
  border-radius: var(--radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.preset-nav-item:hover { background: var(--bg-surface); border-color: var(--border-subtle); }
.preset-nav-item.active {
  background: var(--bg-surface);
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent-soft);
}
.preset-nav-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.preset-nav-name {
  font-size: 0.84rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preset-nav-preview {
  font-size: 0.72rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nav-active-badge,
.nav-default-badge {
  font-size: 0.64rem;
  font-weight: 650;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  flex-shrink: 0;
}
.nav-active-badge { background: var(--accent-soft); color: var(--accent); }
.nav-default-badge { background: var(--bg-muted); color: var(--text-muted); }

.add-preset-trigger { width: 100%; justify-content: center; flex-shrink: 0; }
.io-action-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  flex-shrink: 0;
}
.btn-io { padding: 6px 8px; font-size: 0.76rem; }
.btn-io.active {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}

.preset-detail {
  padding: 18px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  min-height: 0;
}
.detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.detail-header h4 { font-size: 1rem; color: var(--text-primary); }
.detail-title-group { display: flex; align-items: center; gap: 8px; min-width: 0; }
.detail-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.active-tag,
.default-tag {
  font-size: 0.68rem;
  font-weight: 650;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}
.active-tag { background: var(--accent-soft); color: var(--accent); }
.default-tag { background: var(--bg-muted); color: var(--text-muted); }
.is-lock-on {
  border-color: rgba(245, 158, 11, 0.5) !important;
  color: var(--warning) !important;
}

.detail-card,
.detail-card-box {
  padding: 16px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.detail-card-flex { flex: 1; min-height: 0; }
.detail-prompt-group { flex: 1; min-height: 0; display: flex; flex-direction: column; margin-bottom: 0; }
.detail-textarea {
  flex: 1;
  min-height: 220px;
  resize: vertical;
  line-height: 1.55;
  font-size: 0.88rem;
}
.rename-row { display: flex; gap: 8px; align-items: center; }
.rename-row input { flex: 1; min-width: 0; }
.form-hint { font-size: 0.72rem; color: var(--text-muted); margin-top: 4px; }
.card-section-sub { font-size: 0.76rem; color: var(--text-muted); line-height: 1.45; }
.io-textarea {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 0.8rem;
  line-height: 1.5;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  resize: vertical;
}
.detail-form-actions { display: flex; gap: 8px; align-items: center; }

@media (max-width: 720px) {
  .catalog-modal { height: min(88vh, 720px); }
  .catalog-body { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
  .preset-sidebar { border-right: none; border-bottom: 1px solid var(--border-subtle); max-height: 220px; }
}
</style>
