<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { confirmDialog, notify } from '../composables/useFeedback.js'
import { isCancelError, t } from '../i18n/index.js'
import { normalizeApiBaseUrl, probeModelApiModes, sanitizeErrorBody, testApiConnection } from '../utils/api.js'
import { API_SETTING_DEFAULTS, DEFAULT_RETRY_RULES, isValidHttpUrl, normalizeRetryRules, REQUEST_TIMEOUT_OPTIONS, RETRY_RULE_OPTIONS } from '../utils/apiCatalog.js'

const props = defineProps({
  settings: { type: Object, required: true },
  mode: { type: String, default: 'edit' },
})
const emit = defineEmits(['reset'])

const ADVANCED_KEY = 'image-processor-api-advanced-open'
function loadAdvancedOpen() {
  try {
    return localStorage.getItem(ADVANCED_KEY) === '1'
  } catch {
    return false
  }
}
const advancedOpen = ref(loadAdvancedOpen())
const showTimeoutPopover = ref(false)
const timeoutTriggerRef = ref(null)
const timeoutPopoverRef = ref(null)

const showCatalogModal = ref(false)
const editingProviderId = ref('')
const rightPanelView = ref('detail') // 'detail' | 'add'
const showApiKey = ref(false)
const showNewApiKey = ref(false)
const providerDetailRef = ref(null)
const dragArmedModelId = ref('')
const draggingModelId = ref('')
const dragOverModelId = ref('')
const dragOverPosition = ref('before')

const fetchingModels = ref(false)
const fetchStatus = ref({ type: '', text: '' })
const testingConnection = ref(false)
const testStatus = ref({ type: '', text: '' })
const modelSearch = ref('')
const remoteModelsMap = reactive({})
const validUrlBackup = new Map()
let fetchAbort = null
let testAbort = null

function rememberProviderUrl(provider) {
  if (provider && isValidHttpUrl(provider.url)) {
    validUrlBackup.set(provider.id, String(provider.url).trim().replace(/\/+$/, ''))
  }
}

function abortFetchModels() {
  if (fetchAbort) {
    fetchAbort.abort()
    fetchAbort = null
  }
  fetchingModels.value = false
}

function abortTestConnection() {
  if (testAbort) {
    testAbort.abort()
    testAbort = null
  }
  testingConnection.value = false
}

const probingModelId = ref('')
const probeResultsMap = reactive({})
let probeAbort = null

function modelProbeKey(providerId, modelId) {
  return `${providerId}::${modelId}`
}

function getModelProbeResult(providerId, modelId) {
  if (!providerId || !modelId) return null
  return probeResultsMap[modelProbeKey(providerId, modelId)] || null
}

function abortModelProbe() {
  if (probeAbort) {
    probeAbort.abort()
    probeAbort = null
  }
  probingModelId.value = ''
}

async function runModelProbe(provider, model) {
  if (!provider || !model) return
  if (probingModelId.value === model.id) {
    abortModelProbe()
    return
  }
  if (!provider.url?.trim() || !isValidHttpUrl(provider.url.trim())) {
    notify.warning(t('api.invalidUrl'))
    return
  }
  const ok = await confirmDialog({
    title: t('api.probeConfirmTitle'),
    message: t('api.probeConfirmMsg', { name: model.name || model.id }),
    confirmText: t('api.probeConfirmBtn'),
  })
  if (!ok) return

  syncProvider(provider)
  abortModelProbe()
  const controller = new AbortController()
  const key = modelProbeKey(provider.id, model.id)
  probeAbort = controller
  probingModelId.value = model.id

  try {
    const res = await probeModelApiModes(provider.url, provider.apiKey, model.id, controller.signal, 45000)
    if (probeAbort !== controller) return
    probeResultsMap[key] = res
    if (res.recommendedMode) {
      const label = res.recommendedMode === 'chat' ? 'Chat' : 'Images'
      notify.success(t('api.probeDone', { mode: label }))
    } else {
      notify.warning(t('api.probeNone'))
    }
  } catch (err) {
    if (probeAbort !== controller) return
    if (isCancelError(err)) return
    notify.error(sanitizeErrorBody(t('api.probeFailed', { error: err?.message || t('common.unknownError') }), provider.apiKey))
  } finally {
    if (probeAbort === controller) {
      probeAbort = null
      probingModelId.value = ''
    }
  }
}

function applyRecommendedApiMode(provider, model, nextMode) {
  if (!provider || !model || (nextMode !== 'images' && nextMode !== 'chat')) return
  model.apiMode = nextMode
  onModelApiModeChange(provider, model)
  notify.success(t('api.switchedMode', { name: model.name || model.id, mode: nextMode === 'chat' ? 'Chat' : 'Images' }))
}

const providerDraft = reactive({ name: '', url: '', apiKey: '' })
const modelDraft = reactive({ id: '', name: '', apiMode: 'images' })

const currentProvider = computed(() => {
  return props.settings.providers?.find(provider => provider.id === props.settings.activeProviderId)
    || props.settings.providers?.[0]
    || null
})

const editingProvider = computed(() => {
  return props.settings.providers?.find(provider => provider.id === editingProviderId.value)
    || currentProvider.value
    || null
})

const currentModels = computed(() => currentProvider.value?.models || [])
const editingModels = computed(() => editingProvider.value?.models || [])
const usesHttpBaseUrl = computed(() => /^http:\/\//i.test(props.settings.baseUrl || ''))
const isFileProtocol = typeof window !== 'undefined' && window.location?.protocol === 'file:'

function clampConcurrency() {
  const num = Number(props.settings.concurrency)
  props.settings.concurrency = Number.isFinite(num)
    ? Math.min(20, Math.max(1, Math.round(num)))
    : 9
}

function clampRetryCount() {
  const num = Number(props.settings.retryCount)
  props.settings.retryCount = Number.isFinite(num)
    ? Math.min(30, Math.max(1, Math.round(num)))
    : 10
}

const currentRemoteModels = computed(() => {
  const id = editingProvider.value?.id
  return (id && remoteModelsMap[id]) || []
})

const filteredRemoteModels = computed(() => {
  const q = modelSearch.value.trim().toLowerCase()
  if (!q) return currentRemoteModels.value
  return currentRemoteModels.value.filter(id => id.toLowerCase().includes(q))
})

function toggleAdvanced() {
  advancedOpen.value = !advancedOpen.value
  if (!advancedOpen.value) showTimeoutPopover.value = false
  try {
    localStorage.setItem(ADVANCED_KEY, advancedOpen.value ? '1' : '0')
  } catch { /* ignore */ }
}

function setAdvancedOpen(open) {
  advancedOpen.value = Boolean(open)
  if (!advancedOpen.value) showTimeoutPopover.value = false
  try {
    localStorage.setItem(ADVANCED_KEY, advancedOpen.value ? '1' : '0')
  } catch { /* ignore */ }
}

defineExpose({
  getAdvancedOpen: () => advancedOpen.value,
  setAdvancedOpen,
})

function ensureRetryRules() {
  if (!props.settings.retryRules || typeof props.settings.retryRules !== 'object') {
    props.settings.retryRules = { ...DEFAULT_RETRY_RULES }
  }
}

const currentRetryRules = computed(() => normalizeRetryRules(props.settings.retryRules))
const allRetryRulesEnabled = computed(() =>
  RETRY_RULE_OPTIONS.every(opt => currentRetryRules.value[opt.key])
)
const hasCustomRetrySettings = computed(() => {
  if ((props.settings.timeoutSec || 120) !== 120) return true
  return RETRY_RULE_OPTIONS.some(opt => currentRetryRules.value[opt.key] !== DEFAULT_RETRY_RULES[opt.key])
})

function setRetryRule(key, checked) {
  ensureRetryRules()
  props.settings.retryRules[key] = Boolean(checked)
}

function enableAllRetryRules() {
  ensureRetryRules()
  for (const opt of RETRY_RULE_OPTIONS) {
    props.settings.retryRules[opt.key] = true
  }
  props.settings.retry429 = true
}

function resetRetryRules() {
  props.settings.retryRules = { ...DEFAULT_RETRY_RULES }
}

function toggleTimeoutPopover() {
  ensureRetryRules()
  showTimeoutPopover.value = !showTimeoutPopover.value
}

function onDocumentPointerDown(e) {
  if (!showTimeoutPopover.value) return
  if (timeoutTriggerRef.value?.contains(e.target) || timeoutPopoverRef.value?.contains(e.target)) return
  showTimeoutPopover.value = false
}

function displayModel(model) {
  return model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id
}

function syncActiveModelSettings(provider) {
  if (!provider) return
  const modelId = provider.selectedModelId || props.settings.model
  const model = provider.models?.find(item => item.id === modelId)
  props.settings.apiMode = model?.apiMode === 'chat' ? 'chat' : 'images'
  const rememberedPreset = model?.imageParamPreset
  props.settings.imageParamPreset = (rememberedPreset === 'openai' || rememberedPreset === 'google' || rememberedPreset === 'none')
    ? rememberedPreset
    : 'none'
}

function syncActiveFromProvider(provider) {
  if (!provider) return
  props.settings.activeProviderId = provider.id
  props.settings.baseUrl = provider.url
  props.settings.apiKey = provider.apiKey || ''
  props.settings.model = provider.selectedModelId || provider.models[0]?.id || ''
  provider.selectedModelId = props.settings.model
  syncActiveModelSettings(provider)
}

function onProviderChange() {
  syncActiveFromProvider(currentProvider.value)
}

function onModelChange() {
  if (currentProvider.value) {
    currentProvider.value.selectedModelId = props.settings.model
    syncActiveModelSettings(currentProvider.value)
  }
}

function onModelApiModeChange(provider, model) {
  if (provider?.id === props.settings.activeProviderId && props.settings.model === model?.id) {
    props.settings.apiMode = model.apiMode === 'chat' ? 'chat' : 'images'
  }
}

function openCatalog(targetProviderId) {
  editingProviderId.value = targetProviderId || currentProvider.value?.id || props.settings.providers?.[0]?.id || ''
  rememberProviderUrl(editingProvider.value)
  rightPanelView.value = 'detail'
  showApiKey.value = false
  modelSearch.value = ''
  fetchStatus.value = { type: '', text: '' }
  testStatus.value = { type: '', text: '' }
  showCatalogModal.value = true
}

function flushEditingProvider() {
  if (rightPanelView.value === 'detail' && editingProvider.value) {
    syncProvider(editingProvider.value)
  }
}

function closeCatalog() {
  flushEditingProvider()
  abortFetchModels()
  abortTestConnection()
  abortModelProbe()
  showCatalogModal.value = false
  rightPanelView.value = 'detail'
}

function selectEditingProvider(providerId) {
  if (editingProvider.value?.id !== providerId) {
    flushEditingProvider()
  }
  abortFetchModels()
  abortTestConnection()
  abortModelProbe()
  editingProviderId.value = providerId
  rememberProviderUrl(editingProvider.value)
  rightPanelView.value = 'detail'
  showApiKey.value = false
  modelSearch.value = ''
  fetchStatus.value = { type: '', text: '' }
  testStatus.value = { type: '', text: '' }
}

function setAsActive(provider) {
  syncActiveFromProvider(provider)
}

function syncProvider(provider) {
  provider.name = provider.name.trim() || t('common.untitledService')
  const nextUrl = String(provider.url || '').trim().replace(/\/+$/, '')
  if (!nextUrl || !isValidHttpUrl(nextUrl)) {
    const fallbackUrl = validUrlBackup.get(provider.id) || ''
    notify.warning(t('api.invalidUrlExample'))
    if (fallbackUrl) {
      provider.url = fallbackUrl
      if (provider.id === props.settings.activeProviderId) {
        props.settings.baseUrl = fallbackUrl
      }
    }
    return
  }
  provider.url = nextUrl
  rememberProviderUrl(provider)
  if (provider.id === props.settings.activeProviderId) {
    props.settings.baseUrl = provider.url
  }
}

function syncProviderKey(provider) {
  if (provider.id === props.settings.activeProviderId) {
    props.settings.apiKey = provider.apiKey || ''
  }
}

function addProvider() {
  const url = providerDraft.url.trim().replace(/\/+$/, '')
  if (!url) {
    notify.warning(t('api.enterBaseUrl'))
    return
  }
  if (!isValidHttpUrl(url)) {
    notify.warning(t('api.invalidUrlExample'))
    return
  }
  const name = providerDraft.name.trim() || new URL(url).hostname
  const id = `provider-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const nextProvider = {
    id,
    name,
    url,
    apiKey: providerDraft.apiKey.trim(),
    models: [],
    selectedModelId: '',
  }
  props.settings.providers.push(nextProvider)
  rememberProviderUrl(nextProvider)
  editingProviderId.value = id
  syncActiveFromProvider(nextProvider)
  providerDraft.name = ''
  providerDraft.url = ''
  providerDraft.apiKey = ''
  showNewApiKey.value = false
  rightPanelView.value = 'detail'
  fetchStatus.value = { type: '', text: '' }
  testStatus.value = { type: '', text: '' }
  notify.success(t('api.addedService', { name }))
}

async function deleteProvider(provider) {
  if (props.settings.providers.length <= 1) {
    notify.warning(t('api.keepOneService'))
    return
  }
  const ok = await confirmDialog({
    title: t('api.deleteServiceTitle'),
    message: t('api.deleteServiceMsg', { name: provider.name }),
    confirmText: t('common.delete'),
    danger: true,
  })
  if (!ok) return
  const wasActive = provider.id === props.settings.activeProviderId
  const deletedName = provider.name
  props.settings.providers = props.settings.providers.filter(item => item.id !== provider.id)
  delete remoteModelsMap[provider.id]
  const fallback = props.settings.providers[0]
  if (wasActive) {
    syncActiveFromProvider(fallback)
  }
  if (editingProviderId.value === provider.id) {
    editingProviderId.value = fallback?.id || ''
  }
  fetchStatus.value = { type: '', text: '' }
  testStatus.value = { type: '', text: '' }
  notify.info(t('api.deletedService', { name: deletedName }))
}

function hasModel(provider, id) {
  return Boolean(provider?.models?.some(model => model.id === id))
}

function addModelToProvider(provider, id, name, apiMode = 'images') {
  if (!provider) return false
  const cleanId = String(id || '').trim()
  if (!cleanId) return false
  if (hasModel(provider, cleanId)) return false
  const model = {
    id: cleanId,
    name: String(name || '').trim() || cleanId,
    apiMode: apiMode === 'chat' ? 'chat' : 'images',
  }
  provider.models.push(model)
  if (!provider.selectedModelId) {
    provider.selectedModelId = model.id
  }
  if (provider.id === props.settings.activeProviderId && !props.settings.model) {
    props.settings.model = model.id
    syncActiveModelSettings(provider)
  }
  return true
}

function addModel() {
  const provider = editingProvider.value
  if (!provider) return
  const id = modelDraft.id.trim()
  if (!id) {
    notify.warning(t('api.enterModelId'))
    return
  }
  const existing = provider.models.find(model => model.id === id)
  if (existing) {
    provider.selectedModelId = existing.id
    if (provider.id === props.settings.activeProviderId) {
      props.settings.model = existing.id
      syncActiveModelSettings(provider)
    }
    notify.info(t('api.modelExistsSetDefault'))
  } else {
    addModelToProvider(provider, id, modelDraft.name, modelDraft.apiMode)
    provider.selectedModelId = id
    if (provider.id === props.settings.activeProviderId) {
      props.settings.model = id
      syncActiveModelSettings(provider)
    }
  }
  modelDraft.id = ''
  modelDraft.name = ''
  modelDraft.apiMode = 'images'
}

function deleteModel(model) {
  const provider = editingProvider.value
  if (!provider) return
  provider.models = provider.models.filter(item => item.id !== model.id)
  if (provider.selectedModelId === model.id) {
    provider.selectedModelId = provider.models[0]?.id || ''
  }
  if (provider.id === props.settings.activeProviderId) {
    props.settings.model = provider.selectedModelId
    syncActiveModelSettings(provider)
  }
}

function resetModelDrag() {
  dragArmedModelId.value = ''
  draggingModelId.value = ''
  dragOverModelId.value = ''
}

function onModelDragStart(e, id) {
  if (dragArmedModelId.value !== id) {
    e.preventDefault()
    return
  }
  draggingModelId.value = id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
  }
}

function onModelDragOver(e, id) {
  if (!draggingModelId.value || draggingModelId.value === id) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  const rect = e.currentTarget.getBoundingClientRect()
  dragOverPosition.value = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  dragOverModelId.value = id
}

function onModelDragLeave(id) {
  if (dragOverModelId.value === id) dragOverModelId.value = ''
}

function onModelDrop(e, targetId) {
  e.preventDefault()
  const sourceId = draggingModelId.value
  const provider = editingProvider.value
  if (!provider || !sourceId || sourceId === targetId) {
    resetModelDrag()
    return
  }
  const list = provider.models
  const fromIdx = list.findIndex(m => m.id === sourceId)
  const targetIdx = list.findIndex(m => m.id === targetId)
  if (fromIdx === -1 || targetIdx === -1) {
    resetModelDrag()
    return
  }
  const [moved] = list.splice(fromIdx, 1)
  let insertIdx = dragOverPosition.value === 'after' ? targetIdx + 1 : targetIdx
  if (fromIdx < insertIdx) insertIdx -= 1
  list.splice(insertIdx, 0, moved)
  resetModelDrag()
}

async function toggleRemoteModel(id, event) {
  const provider = editingProvider.value
  if (!provider) return
  const container = providerDetailRef.value
  const anchorEl = event?.currentTarget
  const beforeTop = container && anchorEl ? anchorEl.getBoundingClientRect().top : null
  if (hasModel(provider, id)) {
    const existing = provider.models.find(m => m.id === id)
    if (existing) deleteModel(existing)
  } else {
    addModelToProvider(provider, id, id)
  }
  if (beforeTop !== null) {
    await nextTick()
    const delta = anchorEl.getBoundingClientRect().top - beforeTop
    if (Math.abs(delta) > 0.5) {
      container.scrollTop += delta
    }
  }
}

async function fetchModels() {
  const provider = editingProvider.value
  if (!provider) return
  if (!provider.url?.trim() || !isValidHttpUrl(provider.url.trim())) {
    fetchStatus.value = { type: 'error', text: t('api.invalidUrl') }
    return
  }
  syncProvider(provider)
  abortFetchModels()
  const controller = new AbortController()
  const requestProviderId = provider.id
  fetchAbort = controller
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 15000)

  const baseUrl = normalizeApiBaseUrl(provider.url)
  fetchingModels.value = true
  fetchStatus.value = { type: 'loading', text: t('api.fetchingModels') }
  try {
    const headers = provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}
    const response = await fetch(`${baseUrl}/v1/models`, { headers, signal: controller.signal })
    if (!response.ok) {
      const detail = sanitizeErrorBody(await response.text(), provider.apiKey)
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 140)}` : ''}`)
    }
    const payload = await response.json()
    const items = Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload) ? payload : [])
    const ids = [...new Set(items.map(item => String(item?.id || item || '').trim()).filter(Boolean))]
    if (!ids.length) {
      throw new Error(t('api.noModelsReturned'))
    }
    if (fetchAbort !== controller || editingProvider.value?.id !== requestProviderId) return
    remoteModelsMap[requestProviderId] = ids
    fetchStatus.value = {
      type: 'success',
      text: t('api.fetchedModels', { count: ids.length }),
    }
  } catch (error) {
    if (fetchAbort !== controller) return
    if (timedOut) {
      fetchStatus.value = { type: 'error', text: t('api.fetchTimeout') }
    } else if (error?.name === 'AbortError') {
      return
    } else {
      fetchStatus.value = { type: 'error', text: sanitizeErrorBody(t('api.fetchFailed', { error: error.message }), provider.apiKey) }
    }
  } finally {
    clearTimeout(timer)
    if (fetchAbort === controller) {
      fetchAbort = null
      fetchingModels.value = false
    }
  }
}

async function runConnectionTest() {
  const provider = editingProvider.value
  if (!provider) return
  if (!provider.url?.trim() || !isValidHttpUrl(provider.url.trim())) {
    testStatus.value = { type: 'error', text: t('api.invalidUrl') }
    return
  }
  syncProvider(provider)
  abortTestConnection()
  const controller = new AbortController()
  const requestProviderId = provider.id
  testAbort = controller
  testingConnection.value = true
  testStatus.value = { type: 'loading', text: t('api.testingConn') }

  try {
    const res = await testApiConnection(provider.url, provider.apiKey, controller.signal, 15000)
    if (testAbort !== controller || editingProvider.value?.id !== requestProviderId) return
    testStatus.value = {
      type: res.ok ? 'success' : (res.status === 429 ? 'warning' : 'error'),
      text: res.message,
    }
  } catch (err) {
    if (testAbort !== controller) return
    if (isCancelError(err)) return
    testStatus.value = { type: 'error', text: sanitizeErrorBody(t('api.testFailed', { error: err?.message || t('common.unknownError') }), provider.apiKey) }
  } finally {
    if (testAbort === controller) {
      testAbort = null
      testingConnection.value = false
    }
  }
}

function resetSettings() {
  props.settings.retry429 = API_SETTING_DEFAULTS.retry429
  props.settings.retryRules = { ...DEFAULT_RETRY_RULES }
  props.settings.retryCount = API_SETTING_DEFAULTS.retryCount
  props.settings.timeoutSec = API_SETTING_DEFAULTS.timeoutSec
  props.settings.concurrency = API_SETTING_DEFAULTS.concurrency
  showTimeoutPopover.value = false
  notify.info(t('api.settingsReset'))
}

function onKeydown(e) {
  if (e.key !== 'Escape') return
  if (showCatalogModal.value) {
    closeCatalog()
  } else if (showTimeoutPopover.value) {
    showTimeoutPopover.value = false
  }
}

watch(editingProvider, (provider) => {
  rememberProviderUrl(provider)
}, { immediate: true })

watch(showCatalogModal, (open) => {
  document.body.style.overflow = open ? 'hidden' : ''
})

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onDocumentPointerDown)
})
onBeforeUnmount(() => {
  abortFetchModels()
  abortTestConnection()
  abortModelProbe()
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="panel">
    <div class="panel-heading-row">
      <h2>{{ t('api.heading') }}</h2>
      <div class="heading-actions">
        <button class="text-action" type="button" @click="openCatalog()">{{ t('common.manage') }}</button>
        <button
          class="collapse-trigger"
          type="button"
          :aria-expanded="advancedOpen"
          @click="toggleAdvanced"
        >
          <span>{{ advancedOpen ? t('api.advancedOpen') : t('api.advancedClosed') }}</span>
          <svg
            class="collapse-chevron"
            :class="{ open: advancedOpen }"
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 主界面极简：只选服务商与已添加的模型 -->
    <div class="form-group">
      <label>{{ t('api.providerLabel') }}</label>
      <select v-model="settings.activeProviderId" @change="onProviderChange">
        <option v-for="provider in settings.providers" :key="provider.id" :value="provider.id">
          {{ provider.name }}
        </option>
      </select>
      <button
        v-if="!settings.apiKey"
        type="button"
        class="missing-key-hint"
        @click="openCatalog(settings.activeProviderId)"
      >
        <span class="status-dot warn"></span>
        <span>{{ t('api.missingKeyNotice') }}</span>
      </button>
      <span v-if="usesHttpBaseUrl" class="form-hint form-warning">
        {{ t('api.httpsNotice') }}
      </span>
    </div>

    <div class="form-group" :class="{ 'no-bottom-gap': !advancedOpen }">
      <label>{{ t('api.modelLabel') }}</label>
      <select v-if="currentModels.length" v-model="settings.model" @change="onModelChange">
        <option v-for="model in currentModels" :key="model.id" :value="model.id">
          {{ displayModel(model) }}
        </option>
      </select>
      <button v-else class="empty-model" type="button" @click="openCatalog(settings.activeProviderId)">
        {{ t('api.noModels') }}
      </button>
    </div>

    <!-- 高级与请求设置 -->
    <div v-show="advancedOpen" class="settings-section advanced-section">
      <div class="section-title">
        <span>{{ t('api.requestSettings') }}</span>
        <button class="text-action" type="button" @click="resetSettings">{{ t('common.reset') }}</button>
      </div>

      <div class="form-group switch-form-group">
        <div class="switch-row">
          <span class="switch-label-text">
            <span>{{ t('api.autoRetry') }}</span>
            <span class="help-tip" :title="t('api.autoRetryTip')">?</span>
            <button
              ref="timeoutTriggerRef"
              type="button"
              class="timeout-trigger-btn"
              :class="{ active: showTimeoutPopover, 'is-custom': hasCustomRetrySettings }"
              :aria-expanded="showTimeoutPopover"
              aria-haspopup="dialog"
              :aria-label="t('api.retryTimeoutAria')"
              :title="t('api.retryTimeoutTitle', { sec: settings.timeoutSec || 120 })"
              @click="toggleTimeoutPopover"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </span>
          <label class="switch-control">
            <input type="checkbox" v-model="settings.retry429" />
            <span class="switch-track"></span>
          </label>
        </div>

        <div
          v-if="showTimeoutPopover"
          ref="timeoutPopoverRef"
          class="timeout-popover"
          role="dialog"
          :aria-label="t('api.retryTimeoutAria')"
        >
          <label class="label-with-range" for="api-timeout-select">
            <span>{{ t('api.timeoutLabel') }}</span>
            <span class="label-range">{{ t('api.timeoutSub') }}</span>
          </label>
          <select id="api-timeout-select" v-model.number="settings.timeoutSec" :aria-label="t('api.timeoutLabel')">
            <option v-for="sec in REQUEST_TIMEOUT_OPTIONS" :key="sec" :value="sec">
              {{ t('api.timeoutOption', { sec }) }}{{ sec === 120 ? t('api.timeoutDefaultSuffix') : (sec === 300 ? t('api.timeoutPeakSuffix') : '') }}
            </option>
          </select>

          <div class="retry-rules-section">
            <div class="retry-rules-head">
              <span>{{ t('api.retryRulesLabel') }}</span>
              <button
                v-if="!allRetryRulesEnabled"
                type="button"
                class="text-action retry-quick-btn"
                @click="enableAllRetryRules"
              >
                {{ t('api.enableAll') }}
              </button>
              <button
                v-else
                type="button"
                class="text-action retry-quick-btn"
                @click="resetRetryRules"
              >
                {{ t('common.reset') }}
              </button>
            </div>
            <p v-if="!settings.retry429" class="retry-rules-note retry-rules-warn">{{ t('api.retryOffWarn') }}</p>
            <div class="retry-rules-list" :class="{ 'is-muted': !settings.retry429 }">
              <label
                v-for="opt in RETRY_RULE_OPTIONS"
                :key="opt.key"
                class="retry-rule-item"
              >
                <input
                  type="checkbox"
                  :checked="currentRetryRules[opt.key]"
                  @change="setRetryRule(opt.key, $event.target.checked)"
                />
                <span class="retry-rule-copy">
                  <span class="retry-rule-label">{{ opt.label }}</span>
                  <span class="retry-rule-desc">{{ opt.desc }}</span>
                </span>
              </label>
            </div>
            <p class="retry-rules-note">{{ t('api.noAuthRetryNote') }}</p>
          </div>
        </div>
      </div>

      <div class="compact-two-col">
        <div class="form-group">
          <label class="label-with-range">
            <span>{{ t('api.concurrencyLabel') }}</span>
            <span class="label-range">1-20</span>
          </label>
          <div class="compact-stepper compact-sm">
            <button type="button" :disabled="settings.concurrency <= 1" @click="settings.concurrency = Math.max(1, (Number(settings.concurrency) || 9) - 1)">−</button>
            <input
              v-model.number="settings.concurrency"
              type="number"
              min="1"
              max="20"
              :aria-label="t('api.concurrencyLabel')"
              @change="clampConcurrency"
              @blur="clampConcurrency"
            />
            <button type="button" :disabled="settings.concurrency >= 20" @click="settings.concurrency = Math.min(20, (Number(settings.concurrency) || 9) + 1)">+</button>
          </div>
        </div>
        <div class="form-group" :class="{ 'is-muted': !settings.retry429 }">
          <label class="label-with-range">
            <span>{{ t('api.retryCountLabel') }}</span>
            <span class="label-range">1-30</span>
          </label>
          <div class="compact-stepper compact-sm">
            <button type="button" :disabled="!settings.retry429 || settings.retryCount <= 1" @click="settings.retryCount = Math.max(1, (Number(settings.retryCount) || 10) - 1)">−</button>
            <input
              v-model.number="settings.retryCount"
              type="number"
              min="1"
              max="30"
              :disabled="!settings.retry429"
              :aria-label="t('api.retryCountAria')"
              @change="clampRetryCount"
              @blur="clampRetryCount"
            />
            <button type="button" :disabled="!settings.retry429 || settings.retryCount >= 30" @click="settings.retryCount = Math.min(30, (Number(settings.retryCount) || 10) + 1)">+</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 统一左右分栏：服务与模型管理弹窗 -->
    <div v-if="showCatalogModal" class="modal-overlay" @click.self="closeCatalog">
      <div class="catalog-modal" role="dialog" aria-modal="true" :aria-label="t('api.catalogTitle')">
        <div class="modal-heading">
          <div>
            <span class="modal-kicker">PROVIDER & MODEL CATALOG</span>
            <h3>{{ t('api.catalogTitle') }}</h3>
          </div>
          <button class="modal-close" type="button" :aria-label="t('api.catalogCloseAria')" @click="closeCatalog">×</button>
        </div>

        <div class="catalog-split">
          <!-- 左栏：服务商列表 -->
          <aside class="provider-sidebar">
            <div class="provider-list">
              <button
                v-for="provider in settings.providers"
                :key="provider.id"
                type="button"
                class="provider-nav-item"
                :class="{ active: rightPanelView === 'detail' && editingProvider?.id === provider.id }"
                @click="selectEditingProvider(provider.id)"
              >
                <span class="provider-nav-top">
                  <span class="status-dot" :class="{ warn: !provider.apiKey }"></span>
                  <span class="provider-nav-name">{{ provider.name }}</span>
                  <span v-if="provider.id === settings.activeProviderId" class="active-tag">{{ t('common.inUse') }}</span>
                </span>
                <span class="provider-nav-meta">{{ t('api.modelCount', { count: provider.models.length }) }}</span>
              </button>
            </div>
            <button
              type="button"
              class="btn btn-secondary add-provider-trigger"
              @click="rightPanelView = 'add'"
            >
              {{ t('api.addServiceBtn') }}
            </button>
          </aside>

          <!-- 右栏：添加新服务商表单 -->
          <section v-if="rightPanelView === 'add'" class="provider-detail add-provider-box">
            <h4>{{ t('api.addServiceHeading') }}</h4>
            <div class="form-group">
              <label>{{ t('api.displayNameLabel') }}</label>
              <input v-model="providerDraft.name" :placeholder="t('api.serviceNamePlaceholder')" />
            </div>
            <div class="form-group">
              <label>Base URL</label>
              <input v-model="providerDraft.url" placeholder="https://api.example.com" />
            </div>
            <div class="form-group">
              <label>{{ t('api.apiKeyOptionalLabel') }}</label>
              <div class="input-with-action">
                <input
                  v-model="providerDraft.apiKey"
                  :type="showNewApiKey ? 'text' : 'password'"
                  placeholder="sk-..."
                  autocomplete="off"
                />
                <button
                  class="input-icon-btn"
                  type="button"
                  :aria-label="showNewApiKey ? t('api.hideApiKey') : t('api.showApiKey')"
                  @click="showNewApiKey = !showNewApiKey"
                >
                  <svg v-if="showNewApiKey" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                  <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </button>
              </div>
            </div>
            <div class="detail-form-actions">
              <button class="btn btn-primary" type="button" @click="addProvider">{{ t('api.confirmAdd') }}</button>
              <button class="btn btn-secondary" type="button" @click="rightPanelView = 'detail'">{{ t('common.cancel') }}</button>
            </div>
          </section>

          <!-- 右栏：编辑当前服务商 -->
          <section v-else-if="editingProvider" ref="providerDetailRef" class="provider-detail">
            <div class="detail-header">
              <div class="detail-title-group">
                <h4>{{ editingProvider.name }}</h4>
                <span v-if="editingProvider.id === settings.activeProviderId" class="active-tag">{{ t('common.activeInUse') }}</span>
              </div>
              <div class="detail-header-actions">
                <button
                  class="btn btn-secondary btn-fetch"
                  type="button"
                  :disabled="testingConnection"
                  @click="runConnectionTest"
                >
                  {{ testingConnection ? t('api.testing') : t('api.testConnection') }}
                </button>
                <button
                  v-if="editingProvider.id !== settings.activeProviderId"
                  class="btn btn-small"
                  type="button"
                  @click="setAsActive(editingProvider)"
                >
                  {{ t('api.setActive') }}
                </button>
                <button
                  class="icon-delete"
                  type="button"
                  :disabled="settings.providers.length <= 1"
                  @click="deleteProvider(editingProvider)"
                >
                  {{ t('api.deleteService') }}
                </button>
              </div>
            </div>

            <div v-if="testStatus.text" class="connection-test-banner" :class="testStatus.type" role="status">
              {{ testStatus.text }}
            </div>

            <!-- 连接与独立 API Key -->
            <div class="detail-card">
              <div class="catalog-fields provider-fields">
                <label>
                  <span>{{ t('api.displayNameLabel') }}</span>
                  <input v-model="editingProvider.name" @change="syncProvider(editingProvider)" />
                </label>
                <label>
                  <span>Base URL</span>
                  <input v-model="editingProvider.url" placeholder="https://api.example.com" @change="syncProvider(editingProvider)" />
                </label>
              </div>
              <div class="catalog-fields key-field">
                <label>
                  <span>{{ t('api.apiKeyBoundLabel') }}</span>
                  <div class="input-with-action">
                    <input
                      v-model="editingProvider.apiKey"
                      :type="showApiKey ? 'text' : 'password'"
                      placeholder="sk-..."
                      autocomplete="off"
                      @input="syncProviderKey(editingProvider)"
                    />
                    <button
                      class="input-icon-btn"
                      type="button"
                      :aria-label="showApiKey ? t('api.hideApiKey') : t('api.showApiKey')"
                      @click="showApiKey = !showApiKey"
                    >
                      <svg v-if="showApiKey" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                      <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    </button>
                  </div>
                </label>
              </div>
              <p v-if="isFileProtocol" class="form-hint form-warning">
                {{ t('api.fileProtocolKeyWarn') }}
              </p>
            </div>

            <!-- 已添加模型（外部下拉框选项） -->
            <div class="detail-card">
              <div class="card-section-head">
                <h5>{{ t('api.addedModelsHeading') }} <span class="count-pill">{{ editingModels.length }}</span></h5>
                <span class="card-section-sub">{{ t('api.addedModelsSub') }}</span>
              </div>

              <div v-if="editingModels.length" class="added-model-list">
                <div
                  v-for="model in editingModels"
                  :key="model.id"
                  class="catalog-row"
                  :class="{
                    'is-dragging': draggingModelId === model.id,
                    'is-drag-over-before': dragOverModelId === model.id && dragOverPosition === 'before',
                    'is-drag-over-after': dragOverModelId === model.id && dragOverPosition === 'after',
                  }"
                  :draggable="dragArmedModelId === model.id"
                  @dragstart="onModelDragStart($event, model.id)"
                  @dragover="onModelDragOver($event, model.id)"
                  @dragleave="onModelDragLeave(model.id)"
                  @drop="onModelDrop($event, model.id)"
                  @dragend="resetModelDrag"
                >
                  <button
                    type="button"
                    class="model-drag-handle"
                    :disabled="editingModels.length <= 1"
                    :aria-label="t('api.dragModelAria')"
                    :title="t('api.dragModelTitle')"
                    @pointerdown="editingModels.length > 1 && (dragArmedModelId = model.id)"
                    @pointerup="dragArmedModelId = ''"
                    @pointercancel="dragArmedModelId = ''"
                  >
                    <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                      <circle cx="3.5" cy="3" r="1.15" />
                      <circle cx="8.5" cy="3" r="1.15" />
                      <circle cx="3.5" cy="7" r="1.15" />
                      <circle cx="8.5" cy="7" r="1.15" />
                      <circle cx="3.5" cy="11" r="1.15" />
                      <circle cx="8.5" cy="11" r="1.15" />
                    </svg>
                  </button>
                  <div class="catalog-fields model-fields">
                    <label>
                      <span>{{ t('api.modelIdLabel') }}</span>
                      <input :value="model.id" readonly />
                    </label>
                    <label>
                      <span>{{ t('api.displayNameLabel') }}</span>
                      <input v-model="model.name" :placeholder="t('api.customNamePlaceholder')" />
                    </label>
                    <label>
                      <span class="field-label-inline">
                        <span>{{ t('api.interfaceLabel') }}</span>
                        <span
                          class="help-tip help-tip-right"
                          :title="t('api.interfaceTitle')"
                        >?</span>
                      </span>
                      <select v-model="model.apiMode" @change="onModelApiModeChange(editingProvider, model)">
                        <option value="images">Images</option>
                        <option value="chat">Chat</option>
                      </select>
                    </label>
                  </div>
                  <div class="model-row-actions">
                    <button
                      class="btn-model-probe"
                      :class="{ probing: probingModelId === model.id }"
                      type="button"
                      :disabled="Boolean(probingModelId) && probingModelId !== model.id"
                      :title="t('api.probeTitle')"
                      @click="runModelProbe(editingProvider, model)"
                    >
                      {{ probingModelId === model.id ? t('common.cancel') : t('api.probeBtn') }}
                    </button>
                    <button
                      class="icon-delete"
                      type="button"
                      :aria-label="t('api.removeModelAria', { name: model.name || model.id })"
                      @click="deleteModel(model)"
                    >
                      {{ t('common.remove') }}
                    </button>
                  </div>
                  <div
                    v-if="getModelProbeResult(editingProvider.id, model.id)"
                    class="model-probe-result"
                  >
                    <span
                      class="probe-pill"
                      :class="getModelProbeResult(editingProvider.id, model.id).images.ok ? 'is-ok' : 'is-fail'"
                    >
                      Images：{{ getModelProbeResult(editingProvider.id, model.id).images.message }}
                    </span>
                    <span
                      class="probe-pill"
                      :class="getModelProbeResult(editingProvider.id, model.id).chat.ok ? 'is-ok' : 'is-fail'"
                    >
                      Chat：{{ getModelProbeResult(editingProvider.id, model.id).chat.message }}
                    </span>
                    <button
                      v-if="getModelProbeResult(editingProvider.id, model.id).recommendedMode && getModelProbeResult(editingProvider.id, model.id).recommendedMode !== model.apiMode"
                      type="button"
                      class="btn-probe-apply"
                      @click="applyRecommendedApiMode(editingProvider, model, getModelProbeResult(editingProvider.id, model.id).recommendedMode)"
                    >
                      {{ t('api.switchToMode', { mode: getModelProbeResult(editingProvider.id, model.id).recommendedMode === 'chat' ? 'Chat' : 'Images' }) }}
                    </button>
                    <span
                      v-else-if="getModelProbeResult(editingProvider.id, model.id).recommendedMode === model.apiMode"
                      class="probe-best-tag"
                    >{{ t('api.alreadyOptimal') }}</span>
                  </div>
                </div>
              </div>
              <p v-else class="catalog-empty">{{ t('api.noModelsCatalog') }}</p>

              <div class="manual-add-row">
                <input
                  v-model="modelDraft.id"
                  :placeholder="t('api.modelIdPlaceholder')"
                  @keyup.enter="addModel"
                />
                <input
                  v-model="modelDraft.name"
                  :placeholder="t('api.modelNamePlaceholder')"
                  @keyup.enter="addModel"
                />
                <select v-model="modelDraft.apiMode" :aria-label="t('api.modelApiModeAria')">
                  <option value="images">Images</option>
                  <option value="chat">Chat</option>
                </select>
                <button class="btn btn-primary" type="button" @click="addModel">{{ t('api.addModelBtn') }}</button>
              </div>
            </div>

            <!-- 从接口拉取与搜索远端模型 -->
            <div class="detail-card">
              <div class="card-section-head">
                <h5>{{ t('api.fetchModelsHeading') }}</h5>
                <button
                  class="btn btn-secondary btn-fetch"
                  type="button"
                  :disabled="fetchingModels"
                  @click="fetchModels"
                >
                  {{ fetchingModels ? t('api.fetching') : t('api.fetchModelsBtn') }}
                </button>
              </div>
              <span v-if="fetchStatus.text" class="fetch-status" :class="fetchStatus.type">{{ fetchStatus.text }}</span>

              <template v-if="currentRemoteModels.length">
                <div class="remote-search-bar">
                  <input
                    v-model="modelSearch"
                    type="search"
                    :placeholder="t('api.searchModelPlaceholder')"
                  />
                  <span class="remote-count">{{ filteredRemoteModels.length }} / {{ currentRemoteModels.length }}</span>
                </div>
                <div v-if="filteredRemoteModels.length" class="remote-model-list">
                  <div v-for="id in filteredRemoteModels" :key="id" class="remote-model-row">
                    <span class="remote-model-id" :title="id">{{ id }}</span>
                    <button
                      type="button"
                      class="btn btn-small"
                      :class="{ 'is-added': hasModel(editingProvider, id) }"
                      @click="toggleRemoteModel(id, $event)"
                    >
                      {{ hasModel(editingProvider, id) ? t('common.added') : t('common.add') }}
                    </button>
                  </div>
                </div>
                <p v-else class="catalog-empty">{{ t('api.noMatchedModels', { query: modelSearch }) }}</p>
              </template>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel-heading-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.panel-heading-row h2 { margin-bottom: 0; }
.heading-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.collapse-trigger {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.collapse-trigger:hover {
  background: var(--bg-muted);
  color: var(--text-primary);
  border-color: var(--border-strong);
}
.collapse-chevron { transition: transform 0.18s ease; }
.collapse-chevron.open { transform: rotate(180deg); }

.text-action {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 0.76rem;
  font-weight: 550;
  cursor: pointer;
  transition: color 0.15s ease;
}
.text-action:hover:not(:disabled) { color: var(--accent-hover); text-decoration: underline; }
.text-action:disabled { color: var(--text-muted); opacity: 0.6; cursor: wait; }

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  flex-shrink: 0;
}
.status-dot.warn { background: var(--warning); }

.missing-key-hint {
  margin-top: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--warning);
  font: inherit;
  font-size: 0.73rem;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  text-align: left;
}
.missing-key-hint:hover { text-decoration: underline; }
.form-warning { color: var(--danger); white-space: normal; }

.empty-model {
  width: 100%;
  padding: 10px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 0.81rem;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.empty-model:hover {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}

.settings-section {
  margin: 8px 0 0;
  padding: 8px 0 0;
  border-top: 1px solid var(--border-subtle);
}
.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 7px;
}
.section-title span {
  color: var(--text-primary);
  font-size: 0.8rem;
  font-weight: 650;
}
.section-title small {
  color: var(--text-muted);
  font-size: 0.68rem;
}

.no-bottom-gap {
  margin-bottom: 0;
}

.compact-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.compact-two-col.single-col { grid-template-columns: 1fr; }
.compact-two-col .form-group { margin-bottom: 0; }
.compact-select { height: 32px; padding-top: 4px !important; padding-bottom: 4px !important; font-size: 0.8rem !important; }
.label-with-range {
  display: flex !important;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}
.label-range {
  font-size: 0.67rem;
  font-weight: 450;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.compact-stepper {
  display: grid;
  grid-template-columns: 30px 1fr 30px;
  align-items: stretch;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.compact-stepper:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
  background: var(--bg-surface);
}
.compact-stepper button,
.compact-stepper input {
  height: 32px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.83rem;
}
.compact-stepper button {
  cursor: pointer;
  color: var(--text-secondary);
  transition: background 0.15s ease, color 0.15s ease;
}
.compact-stepper button:first-child { border-right: 1px solid var(--border-subtle); }
.compact-stepper button:last-child { border-left: 1px solid var(--border-subtle); }
.compact-stepper button:hover:not(:disabled) {
  background: var(--accent-soft);
  color: var(--accent);
}
.compact-stepper button:disabled { opacity: 0.35; cursor: not-allowed; }
.compact-stepper input {
  min-width: 0;
  padding: 0;
  text-align: center;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  -moz-appearance: textfield;
}
.compact-stepper input:focus { outline: none; box-shadow: none; }
.compact-stepper input::-webkit-inner-spin-button { -webkit-appearance: none; }

.switch-form-group {
  position: relative;
  margin-bottom: 6px;
}
.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.switch-label-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  font-weight: 550;
  color: var(--text-primary);
}
.timeout-trigger-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--border-default);
  background: var(--bg-muted);
  color: var(--text-muted);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.timeout-trigger-btn:hover,
.timeout-trigger-btn.active {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent);
}
.timeout-trigger-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.timeout-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 120;
  max-height: 70vh;
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  box-shadow: var(--shadow-modal);
}
.timeout-popover .label-with-range {
  margin-bottom: 6px;
}
.timeout-popover select {
  width: 100%;
}
.retry-rules-section {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}
.retry-rules-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-primary);
}
.retry-quick-btn {
  font-size: 0.72rem;
}
.retry-rules-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.retry-rule-item {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.14s ease;
}
.retry-rule-item:hover {
  background: var(--bg-subtle);
}
.retry-rule-item input[type='checkbox'] {
  margin-top: 2px;
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
  flex-shrink: 0;
  cursor: pointer;
}
.retry-rule-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.retry-rule-label {
  font-size: 0.76rem;
  font-weight: 550;
  color: var(--text-primary);
  line-height: 1.3;
}
.retry-rule-desc {
  font-size: 0.68rem;
  color: var(--text-muted);
  line-height: 1.25;
}
.retry-rules-note {
  margin: 7px 0 0;
  font-size: 0.68rem;
  color: var(--text-muted);
  line-height: 1.35;
}
.retry-rules-warn {
  margin: 0 0 6px;
  color: var(--warning);
}
.switch-control {
  position: relative;
  display: inline-flex;
  width: 36px;
  height: 20px;
  flex-shrink: 0;
  cursor: pointer;
}
.switch-control input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}
.switch-track {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-pill);
  background: var(--bg-muted);
  border: 1px solid var(--border-default);
  transition: background 0.18s ease, border-color 0.18s ease;
}
.switch-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform 0.18s ease;
}
.switch-control input:checked + .switch-track {
  background: var(--accent);
  border-color: var(--accent);
}
.switch-control input:checked + .switch-track::after {
  transform: translateX(16px);
}
.switch-control input:focus-visible + .switch-track {
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.is-muted { opacity: 0.52; pointer-events: none; }

/* Unified split modal */
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(9, 11, 16, 0.54);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.catalog-modal {
  width: min(920px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  padding: 22px;
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  background: var(--bg-surface);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}
.modal-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 16px;
  flex-shrink: 0;
}
.modal-heading h3 {
  margin-top: 3px;
  color: var(--text-primary);
  font-size: 1.12rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.modal-kicker {
  color: var(--accent);
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.modal-close {
  width: 32px;
  height: 32px;
  border: 1px solid var(--border-default);
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 1.1rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.modal-close:hover {
  background: var(--bg-muted);
  color: var(--text-primary);
  border-color: var(--border-strong);
}

.catalog-split {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 18px;
  min-height: 0;
  flex: 1;
  overflow: hidden;
}
.provider-sidebar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 14px;
  border-right: 1px solid var(--border-subtle);
  min-height: 0;
}
.provider-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  flex: 1;
}
.provider-nav-item {
  width: 100%;
  padding: 10px 11px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.provider-nav-item:hover {
  background: var(--bg-subtle);
  color: var(--text-primary);
}
.provider-nav-item.active {
  background: var(--accent-soft);
  border-color: rgba(79, 70, 229, 0.24);
  color: var(--text-primary);
}
.provider-nav-top {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.provider-nav-name {
  font-size: 0.83rem;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
.provider-nav-meta {
  font-size: 0.7rem;
  color: var(--text-muted);
  padding-left: 14px;
}
.active-tag {
  font-size: 0.64rem;
  font-weight: 650;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
  flex-shrink: 0;
}
.add-provider-trigger { width: 100%; justify-content: center; flex-shrink: 0; }

.provider-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  padding-right: 4px;
  min-height: 0;
}
.add-provider-box {
  padding: 18px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  align-self: start;
}
.add-provider-box h4 {
  font-size: 0.94rem;
  font-weight: 700;
  color: var(--text-primary);
}
.detail-form-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.detail-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
}
.detail-title-group h4 {
  font-size: 0.98rem;
  font-weight: 700;
  color: var(--text-primary);
}
.detail-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.detail-card {
  padding: 14px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.card-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.card-section-head h5 {
  font-size: 0.82rem;
  font-weight: 650;
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.card-section-sub {
  font-size: 0.7rem;
  color: var(--text-muted);
}

.catalog-fields {
  display: grid;
  gap: 10px;
  min-width: 0;
}
.provider-fields { grid-template-columns: minmax(130px, 0.42fr) minmax(200px, 1fr); }
.model-fields { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) 96px; flex: 1; }
.key-field { grid-template-columns: 1fr; }
.catalog-fields label { min-width: 0; }
.catalog-fields label > span {
  display: block;
  margin-bottom: 5px;
  color: var(--text-muted);
  font-size: 0.7rem;
  font-weight: 550;
}
.catalog-fields input,
.catalog-fields select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.81rem;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.catalog-fields select,
.manual-add-row select {
  appearance: none;
  -webkit-appearance: none;
  padding-right: 28px;
  background-image: var(--select-arrow);
  background-repeat: no-repeat;
  background-position: right 8px center;
  cursor: pointer;
}
.catalog-fields input:focus,
.catalog-fields select:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.catalog-fields input[readonly] {
  color: var(--text-muted);
  background: var(--bg-muted);
}

.input-with-action {
  position: relative;
  display: flex;
  align-items: center;
}
.input-with-action input { padding-right: 36px; }
.input-icon-btn {
  position: absolute;
  right: 6px;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s ease, color 0.15s ease;
}
.input-icon-btn:hover {
  background: var(--bg-muted);
  color: var(--text-primary);
}

.added-model-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 2px;
}
.catalog-row {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 9px;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  transition: opacity 0.15s ease, border-color 0.15s ease;
}
.catalog-row.is-dragging {
  opacity: 0.45;
}
.catalog-row.is-drag-over-before::before,
.catalog-row.is-drag-over-after::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  border-radius: 1px;
  background: var(--accent);
  pointer-events: none;
}
.catalog-row.is-drag-over-before::before {
  top: -5px;
}
.catalog-row.is-drag-over-after::after {
  bottom: -5px;
}
.model-drag-handle {
  width: 20px;
  height: 33px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: grab;
  transition: background 0.15s ease, color 0.15s ease;
}
.model-drag-handle:hover:not(:disabled) {
  background: var(--accent-soft);
  color: var(--accent);
}
.model-drag-handle:active:not(:disabled) {
  cursor: grabbing;
}
.model-drag-handle:disabled {
  opacity: 0.3;
  cursor: default;
}
.icon-delete {
  height: 33px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 0.75rem;
  font-weight: 550;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease;
}
.icon-delete:hover:not(:disabled) {
  color: #fff;
  background: var(--danger);
}
.icon-delete:disabled { opacity: 0.38; cursor: not-allowed; }

.manual-add-row {
  display: grid;
  grid-template-columns: 1fr 1fr 96px auto;
  gap: 8px;
}
.manual-add-row input,
.manual-add-row select {
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background-color: var(--bg-surface);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.8rem;
}
.manual-add-row input:focus,
.manual-add-row select:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}

.btn-fetch {
  padding: 6px 12px;
  font-size: 0.76rem;
}
.fetch-status {
  display: block;
  font-size: 0.74rem;
  line-height: 1.4;
  word-break: break-word;
}
.fetch-status.loading { color: var(--text-muted); }
.fetch-status.success { color: var(--success); }
.fetch-status.error { color: var(--danger); }

.connection-test-banner {
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  line-height: 1.45;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
}
.connection-test-banner.success {
  background: var(--success-soft);
  color: var(--success);
  border-color: transparent;
}
.connection-test-banner.warning {
  background: var(--warning-soft);
  color: var(--warning);
  border-color: transparent;
}
.connection-test-banner.error {
  background: var(--danger-soft);
  color: var(--danger);
  border-color: transparent;
}

.remote-search-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}
.remote-search-bar input {
  flex: 1;
  min-width: 0;
  padding: 7px 11px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.8rem;
}
.remote-search-bar input:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.remote-count {
  font-size: 0.72rem;
  color: var(--text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.remote-model-list {
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
}
.remote-model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-subtle);
}
.remote-model-row:last-child { border-bottom: none; }
.remote-model-row:hover { background: var(--bg-subtle); }
.remote-model-id {
  font-size: 0.79rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.btn-small.is-added {
  background: var(--success-soft);
  color: var(--success);
}
.btn-small.is-added:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.catalog-empty {
  padding: 16px;
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  text-align: center;
  font-size: 0.79rem;
}

.image-params-group { margin-bottom: 8px; }
.image-params-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.image-params-head > label { margin-bottom: 0; }
.preset-segment {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  gap: 2px;
}
.preset-seg-btn {
  padding: 3px 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.preset-seg-btn:hover { color: var(--text-primary); }
.preset-seg-btn.active {
  background: var(--bg-surface);
  color: var(--accent);
  box-shadow: var(--shadow-xs);
}
.image-params-fields {
  margin-top: 8px;
}
.generate-task-fields {
  margin-top: 6px;
  margin-bottom: 6px;
}
.image-params-fields .form-group,
.generate-task-fields .form-group {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 0;
}
.image-params-fields .form-group label,
.generate-task-fields .form-group label {
  margin-bottom: 0;
  white-space: nowrap;
  flex-shrink: 0;
}
.image-params-fields .form-group select,
.generate-task-fields .form-group select,
.generate-task-fields .form-group .compact-stepper {
  flex: 1;
  min-width: 0;
}
.image-params-fields.is-disabled {
  opacity: 0.52;
}
.image-params-fields.is-disabled select:disabled {
  cursor: not-allowed;
  background-color: var(--bg-muted);
  color: var(--text-muted);
}
.field-label-inline {
  display: inline-flex !important;
  align-items: center;
  gap: 5px;
}

@media (max-width: 760px) {
  .modal-overlay { padding: 10px; }
  .catalog-modal { padding: 16px; }
  .catalog-split {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }
  .provider-sidebar {
    border-right: none;
    border-bottom: 1px solid var(--border-subtle);
    padding-right: 0;
    padding-bottom: 12px;
  }
  .provider-list {
    flex-direction: row;
    overflow-x: auto;
    flex: none;
  }
  .provider-nav-item {
    min-width: 150px;
  }
  .provider-fields,
  .model-fields,
  .manual-add-row { grid-template-columns: 1fr; }
  .catalog-row { align-items: stretch; flex-direction: column; }
  .icon-delete { align-self: flex-end; }
}
.model-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.btn-model-probe {
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface, var(--bg-panel));
  color: var(--text-primary);
  font-size: 0.78rem;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}
.btn-model-probe:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.btn-model-probe.probing {
  border-color: var(--warning, #d97706);
  color: var(--warning, #d97706);
}
.btn-model-probe:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.catalog-row.model-row {
  flex-wrap: wrap;
}
.model-probe-result {
  flex-basis: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  margin-top: 6px;
  border-top: 1px dashed var(--border-subtle);
  font-size: 0.76rem;
}
.probe-pill {
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
}
.probe-pill.is-ok {
  color: #15803d;
  background: rgba(22, 163, 74, 0.12);
  border-color: rgba(22, 163, 74, 0.25);
}
.probe-pill.is-fail {
  color: #b91c1c;
  background: rgba(239, 68, 68, 0.1);
  border-color: rgba(239, 68, 68, 0.22);
}
.btn-probe-apply {
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--accent);
  background: var(--accent);
  color: #fff;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}
.btn-probe-apply:hover {
  background: var(--accent-hover);
}
.probe-best-tag {
  color: var(--text-muted);
  font-weight: 500;
}
</style>
