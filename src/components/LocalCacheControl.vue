<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { confirmDialog, notify } from '../composables/useFeedback.js'
import { copyTextToClipboard } from '../utils/clipboard.js'
import { MIGRATION_SECTIONS, parseMigrationBundle } from '../utils/dataMigration.js'
import { t } from '../i18n/index.js'
import { downloadBlob } from '../utils/image.js'

const props = defineProps({
  enabled: { type: Boolean, default: false },
  stats: {
    type: Object,
    default: () => ({ totalBytes: 0, inputCount: 0, resultCount: 0, logCount: 0, historyCount: 0 }),
  },
  exporting: { type: Boolean, default: false },
  processing: { type: Boolean, default: false },
  hasAnyData: { type: Boolean, default: false },
  migrationSummary: {
    type: Object,
    default: () => ({ providerCount: 0, modelCount: 0, promptCount: 0 }),
  },
  buildExportJson: { type: Function, default: null },
  applyImportMigration: { type: Function, default: null },
})

const emit = defineEmits(['toggle', 'export-archive', 'export-and-clear', 'clear-cache'])

const open = ref(false)
const activeTab = ref('cache') // 'cache' | 'migration'
const migrationView = ref('export') // 'export' | 'import'
const rootRef = ref(null)
const fileInputRef = ref(null)

// 导出选项
const exportSelection = reactive({
  apiProviders: true,
  apiParams: true,
  prompts: true,
  preferences: true,
})
const includeApiKey = ref(false)

// 导入状态
const importPasteOpen = ref(false)
const importRawText = ref('')
const importError = ref('')
const parsedImport = ref(null)
const importSelection = reactive({
  apiProviders: false,
  apiParams: false,
  prompts: false,
  preferences: false,
})
const importMode = ref('merge') // 'merge' | 'overwrite'

const sizeText = computed(() => {
  const bytes = props.stats?.totalBytes || 0
  if (bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
})

const canExport = computed(() => props.hasAnyData && !props.exporting)
const canClear = computed(() => (props.hasAnyData || (props.stats?.totalBytes || 0) > 0) && !props.processing && !props.exporting)
const hasExportSelection = computed(() => Object.values(exportSelection).some(Boolean))
const hasImportSelection = computed(() =>
  Boolean(parsedImport.value) && MIGRATION_SECTIONS.some(s => parsedImport.value.availableSections[s.key] && importSelection[s.key])
)

function sectionMeta(key) {
  const m = props.migrationSummary || {}
  if (key === 'apiProviders') return t('migration.providersSummary', { providers: m.providerCount || 0, models: m.modelCount || 0 })
  if (key === 'prompts') return t('migration.promptsSummary', { count: m.promptCount || 0 })
  return ''
}

function importSectionMeta(key) {
  const s = parsedImport.value?.summary
  if (!s) return ''
  if (key === 'apiProviders') {
    return t(s.hasApiKeys ? 'migration.providersSummaryWithKey' : 'migration.providersSummary', {
      providers: s.providerCount,
      models: s.modelCount,
    })
  }
  if (key === 'prompts') return t('migration.promptsSummary', { count: s.promptCount })
  return ''
}

function resetImportState() {
  importError.value = ''
  parsedImport.value = null
  importRawText.value = ''
  importMode.value = 'merge'
  for (const s of MIGRATION_SECTIONS) {
    importSelection[s.key] = false
  }
}

function parseRawForImport(text) {
  importError.value = ''
  parsedImport.value = null
  try {
    const result = parseMigrationBundle(text)
    parsedImport.value = result
    for (const s of MIGRATION_SECTIONS) {
      importSelection[s.key] = Boolean(result.availableSections[s.key])
    }
    importMode.value = 'merge'
  } catch (err) {
    importError.value = err.message || t('migration.parseError')
  }
}

async function onImportFileChange(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  try {
    const text = await file.text()
    importRawText.value = text
    parseRawForImport(text)
  } catch {
    importError.value = t('migration.readFileError')
  }
}

function handleParsePasted() {
  parseRawForImport(importRawText.value)
}

function buildSelectedExportString() {
  if (typeof props.buildExportJson !== 'function') return ''
  return props.buildExportJson({
    sections: { ...exportSelection },
    includeApiKey: exportSelection.apiProviders && includeApiKey.value,
  })
}

function handleDownloadMigration() {
  if (!hasExportSelection.value) return
  const json = buildSelectedExportString()
  if (!json) return
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  downloadBlob(blob, `ai-img-lite-config-${stamp}.json`)
  notify.success(t('migration.exported'))
}

async function handleCopyMigration() {
  if (!hasExportSelection.value) return
  const json = buildSelectedExportString()
  if (!json) return
  try {
    await copyTextToClipboard(json)
    notify.success(t('migration.copied'))
  } catch {
    notify.error(t('migration.copyFailed'))
  }
}

async function handleConfirmImport() {
  if (!hasImportSelection.value || typeof props.applyImportMigration !== 'function') return
  if (importMode.value === 'overwrite') {
    const ok = await confirmDialog({
      title: t('migration.overwriteConfirmTitle'),
      message: t('migration.overwriteConfirmMsg'),
      confirmText: t('migration.overwriteConfirmBtn'),
      danger: true,
    })
    if (!ok) return
  }
  const res = props.applyImportMigration({
    bundle: parsedImport.value.bundle,
    selectedSections: { ...importSelection },
    mode: importMode.value,
  })
  if (res !== false) {
    resetImportState()
    importPasteOpen.value = false
  }
}

function onClickOutside(e) {
  if (!open.value) return
  if (e.target?.closest?.('.feedback-overlay')) return
  if (rootRef.value && !rootRef.value.contains(e.target)) {
    open.value = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape' && open.value) {
    open.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onClickOutside)
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onClickOutside)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="rootRef" class="cache-control">
    <button
      type="button"
      class="btn-cache"
      :class="{ active: enabled }"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="cache-dot" :class="{ on: enabled }" aria-hidden="true"></span>
      <span>{{ t('cache.buttonLabel') }}</span>
      <span v-if="enabled && stats.totalBytes > 0" class="cache-size-chip">{{ sizeText }}</span>
    </button>

    <div v-if="open" class="cache-popover" role="dialog" :aria-label="t('cache.dialogAria')">
      <div class="popover-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'cache'"
          class="popover-tab"
          :class="{ active: activeTab === 'cache' }"
          @click="activeTab = 'cache'"
        >
          {{ t('cache.tabCache') }}
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'migration'"
          class="popover-tab"
          :class="{ active: activeTab === 'migration' }"
          @click="activeTab = 'migration'"
        >
          {{ t('cache.tabMigration') }}
        </button>
      </div>

      <!-- Tab 1: 本地缓存 -->
      <template v-if="activeTab === 'cache'">
        <div class="cache-row">
          <div class="cache-label-group">
            <strong>{{ t('cache.title') }}</strong>
            <small>{{ t('cache.desc') }}</small>
          </div>
          <label class="cache-switch" :aria-label="enabled ? t('cache.disableAria') : t('cache.enableAria')">
            <input type="checkbox" :checked="enabled" @change="emit('toggle')" />
            <span class="cache-switch-track"></span>
          </label>
        </div>

        <div class="cache-stats-box">
          <span>{{ t('cache.statInputs', { count: stats.inputCount }) }}</span>
          <span>{{ t('cache.statResults', { count: stats.resultCount }) }}</span>
          <span>{{ t('cache.statLogs', { count: stats.logCount }) }}</span>
          <span>{{ t('cache.statHistory', { count: stats.historyCount }) }}</span>
          <span class="cache-stats-size">{{ enabled ? t('cache.sizeLabel') : (stats.totalBytes > 0 ? t('cache.residualLabel') : t('cache.sizeLabel')) }} {{ sizeText }}</span>
        </div>

        <p class="cache-tip">{{ t('cache.offTip') }}</p>

        <div class="cache-actions">
          <button
            type="button"
            class="btn btn-secondary cache-action-btn"
            :disabled="!canExport"
            @click="emit('export-archive')"
          >
            {{ exporting ? t('cache.exporting') : t('cache.exportZip') }}
          </button>
          <button
            type="button"
            class="btn btn-primary cache-action-btn"
            :disabled="!canExport || processing"
            @click="emit('export-and-clear')"
          >
            {{ t('cache.exportAndClear') }}
          </button>
        </div>

        <button
          type="button"
          class="btn btn-clear cache-clear-all-btn"
          :disabled="!canClear"
          @click="emit('clear-cache')"
        >
          {{ t('cache.clearAll') }}
        </button>
      </template>

      <!-- Tab 2: 配置迁移 -->
      <template v-else>
        <div class="mig-subtabs">
          <button
            type="button"
            class="mig-subtab"
            :class="{ active: migrationView === 'export' }"
            @click="migrationView = 'export'"
          >
            {{ t('migration.tabExport') }}
          </button>
          <button
            type="button"
            class="mig-subtab"
            :class="{ active: migrationView === 'import' }"
            @click="migrationView = 'import'"
          >
            {{ t('migration.tabImport') }}
          </button>
        </div>

        <!-- 导出子视图 -->
        <div v-if="migrationView === 'export'" class="mig-panel">
          <p class="cache-tip">{{ t('migration.exportTip') }}</p>
          <div class="mig-check-list">
            <label v-for="section in MIGRATION_SECTIONS" :key="section.key" class="mig-check-item">
              <input v-model="exportSelection[section.key]" type="checkbox" />
              <div class="mig-check-copy">
                <div class="mig-check-title">
                  <span>{{ section.label }}</span>
                  <small v-if="sectionMeta(section.key)" class="mig-meta">{{ sectionMeta(section.key) }}</small>
                </div>
                <span class="mig-desc">{{ section.desc }}</span>
              </div>
            </label>
          </div>

          <div v-if="exportSelection.apiProviders" class="mig-key-box">
            <label class="mig-key-toggle">
              <input v-model="includeApiKey" type="checkbox" />
              <span>{{ t('migration.includeApiKey') }}</span>
            </label>
            <p v-if="includeApiKey" class="mig-warning">
              {{ t('migration.apiKeyWarning') }}
            </p>
          </div>

          <div class="cache-actions">
            <button
              type="button"
              class="btn btn-primary cache-action-btn"
              :disabled="!hasExportSelection"
              @click="handleDownloadMigration"
            >
              {{ t('migration.downloadJson') }}
            </button>
            <button
              type="button"
              class="btn btn-secondary cache-action-btn"
              :disabled="!hasExportSelection"
              @click="handleCopyMigration"
            >
              {{ t('migration.copyJson') }}
            </button>
          </div>
        </div>

        <!-- 导入子视图 -->
        <div v-else class="mig-panel">
          <p class="cache-tip">{{ t('migration.importTip') }}</p>
          <div class="cache-actions">
            <button type="button" class="btn btn-secondary cache-action-btn" @click="fileInputRef?.click()">
              {{ t('migration.chooseFile') }}
            </button>
            <button
              type="button"
              class="btn btn-secondary cache-action-btn"
              @click="importPasteOpen = !importPasteOpen"
            >
              {{ importPasteOpen ? t('migration.collapsePaste') : t('migration.pasteJson') }}
            </button>
          </div>
          <input
            ref="fileInputRef"
            type="file"
            accept=".json,application/json"
            hidden
            @change="onImportFileChange"
          />

          <div v-if="importPasteOpen" class="mig-paste-box">
            <textarea
              v-model="importRawText"
              class="mig-textarea"
              rows="5"
              :placeholder="t('migration.pastePlaceholder')"
            ></textarea>
            <button type="button" class="btn btn-secondary cache-action-btn" @click="handleParsePasted">
              {{ t('migration.parseBtn') }}
            </button>
          </div>

          <p v-if="importError" class="mig-error">{{ importError }}</p>

          <div v-if="parsedImport" class="mig-preview">
            <div class="mig-preview-head">
              <strong>{{ t('migration.detectedSections') }}</strong>
              <span v-if="parsedImport.isLegacyProviders" class="mig-legacy-pill">{{ t('migration.legacyProvidersPill') }}</span>
            </div>

            <div class="mig-check-list">
              <label
                v-for="section in MIGRATION_SECTIONS.filter(s => parsedImport.availableSections[s.key])"
                :key="section.key"
                class="mig-check-item"
              >
                <input v-model="importSelection[section.key]" type="checkbox" />
                <div class="mig-check-copy">
                  <div class="mig-check-title">
                    <span>{{ section.label }}</span>
                    <small v-if="importSectionMeta(section.key)" class="mig-meta">{{ importSectionMeta(section.key) }}</small>
                  </div>
                </div>
              </label>
            </div>

            <div class="mig-mode-row" role="radiogroup" :aria-label="t('migration.importModeAria')">
              <label class="mig-mode-option" :class="{ active: importMode === 'merge' }">
                <input v-model="importMode" type="radio" value="merge" />
                <span>{{ t('migration.modeMerge') }}</span>
              </label>
              <label class="mig-mode-option" :class="{ active: importMode === 'overwrite' }">
                <input v-model="importMode" type="radio" value="overwrite" />
                <span>{{ t('migration.modeOverwrite') }}</span>
              </label>
            </div>

            <p v-if="importMode === 'overwrite'" class="mig-warning">
              {{ t('migration.overwriteWarn') }}
            </p>

            <div class="cache-actions">
              <button
                type="button"
                class="btn btn-primary cache-action-btn"
                :disabled="!hasImportSelection"
                @click="handleConfirmImport"
              >
                {{ t('migration.confirmImport') }}
              </button>
              <button type="button" class="btn btn-secondary cache-action-btn" @click="resetImportState">
                {{ t('migration.clearBtn') }}
              </button>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.cache-control {
  position: relative;
  flex-shrink: 0;
}
.btn-cache {
  height: 38px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #cbd5e1;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 550;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.btn-cache:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  border-color: rgba(255, 255, 255, 0.22);
}
.btn-cache.active {
  border-color: rgba(74, 222, 128, 0.45);
  color: #f8fafc;
}
.cache-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #64748b;
  flex-shrink: 0;
}
.cache-dot.on {
  background: #4ade80;
  box-shadow: 0 0 0 2px rgba(74, 222, 128, 0.25);
}
.cache-size-chip {
  font-size: 0.68rem;
  color: #cbd5e1;
  background: rgba(255, 255, 255, 0.1);
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-variant-numeric: tabular-nums;
}

.cache-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  width: min(370px, calc(100vw - 24px));
  max-height: min(82vh, 640px);
  overflow-y: auto;
  padding: 14px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-modal);
  color: var(--text-primary);
  z-index: 200;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.popover-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
}
.popover-tab {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.popover-tab.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: var(--shadow-sm);
}

.mig-subtabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.mig-subtab {
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.76rem;
  font-weight: 550;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.mig-subtab.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
}

.mig-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.mig-check-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mig-check-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  cursor: pointer;
}
.mig-check-item input[type='checkbox'] {
  margin-top: 2px;
  accent-color: var(--accent);
  flex-shrink: 0;
}
.mig-check-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.mig-check-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.79rem;
  font-weight: 600;
  color: var(--text-primary);
}
.mig-meta {
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--text-muted);
  white-space: nowrap;
}
.mig-desc {
  font-size: 0.69rem;
  color: var(--text-muted);
  line-height: 1.35;
}

.mig-key-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mig-key-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.76rem;
  color: var(--text-secondary);
  cursor: pointer;
}
.mig-key-toggle input[type='checkbox'] {
  accent-color: var(--accent);
}
.mig-warning {
  font-size: 0.7rem;
  color: var(--warning);
  background: var(--warning-soft);
  padding: 6px 9px;
  border-radius: var(--radius-sm);
  line-height: 1.4;
}
.mig-error {
  font-size: 0.73rem;
  color: var(--danger);
  background: var(--danger-soft, rgba(239, 68, 68, 0.12));
  padding: 6px 9px;
  border-radius: var(--radius-sm);
}

.mig-paste-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mig-textarea {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font-size: 0.74rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  resize: vertical;
}

.mig-preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--border-subtle);
}
.mig-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.78rem;
}
.mig-legacy-pill {
  font-size: 0.65rem;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
}

.mig-mode-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.mig-mode-option {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  font-size: 0.73rem;
  color: var(--text-secondary);
  cursor: pointer;
}
.mig-mode-option.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.mig-mode-option input {
  display: none;
}

.cache-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.cache-label-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cache-label-group strong {
  font-size: 0.86rem;
  color: var(--text-primary);
}
.cache-label-group small {
  font-size: 0.71rem;
  color: var(--text-muted);
}

.cache-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  flex-shrink: 0;
}
.cache-switch input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}
.cache-switch-track {
  width: 38px;
  height: 22px;
  border-radius: var(--radius-pill);
  background: var(--bg-muted);
  border: 1px solid var(--border-default);
  position: relative;
  transition: background 0.16s ease, border-color 0.16s ease;
}
.cache-switch-track::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  transition: transform 0.16s ease;
}
.cache-switch input:checked + .cache-switch-track {
  background: var(--accent);
  border-color: var(--accent);
}
.cache-switch input:checked + .cache-switch-track::after {
  transform: translateX(16px);
}

.cache-stats-box {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 0.72rem;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.cache-stats-size {
  width: 100%;
  color: var(--text-primary);
  font-weight: 600;
}
.cache-tip {
  font-size: 0.71rem;
  color: var(--text-muted);
  line-height: 1.4;
}
.cache-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.cache-action-btn {
  padding: 7px 8px;
  font-size: 0.76rem;
}
.cache-clear-all-btn {
  width: 100%;
  padding: 7px 10px;
  font-size: 0.76rem;
}
</style>
