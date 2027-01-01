<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { displayWorkspaceName, t } from '../i18n/index.js'

const props = defineProps({
  workspaces: { type: Array, required: true },
  activeId: { type: String, required: true },
  disabled: { type: Boolean, default: false },
})

const emit = defineEmits(['select', 'create', 'rename', 'delete'])

const open = ref(false)
const rootRef = ref(null)

const activeWorkspace = computed(() =>
  props.workspaces.find(ws => ws.id === props.activeId) || props.workspaces[0] || { id: '', name: '默认工作区' }
)
const activeWorkspaceLabel = computed(() => displayWorkspaceName(activeWorkspace.value.name))

function toggleOpen() {
  if (props.disabled) return
  open.value = !open.value
}

function handleSelect(id) {
  open.value = false
  if (id !== props.activeId) {
    emit('select', id)
  }
}

function handleCreate() {
  open.value = false
  emit('create')
}

function handleRename(id) {
  open.value = false
  emit('rename', id)
}

function handleDelete(id) {
  if (props.workspaces.length <= 1) return
  open.value = false
  emit('delete', id)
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
  <div ref="rootRef" class="ws-switcher">
    <button
      type="button"
      class="ws-trigger"
      :class="{ open }"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :title="disabled ? t('workspace.triggerDisabledTitle') : t('workspace.triggerTitle', { name: activeWorkspaceLabel })"
      @click="toggleOpen"
    >
      <svg class="ws-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      </svg>
      <span class="ws-name">{{ activeWorkspaceLabel }}</span>
      <svg class="ws-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </button>

    <div v-if="open" class="ws-popover" role="dialog" :aria-label="t('workspace.dialogAria')">
      <div class="ws-popover-head">
        <strong>{{ t('workspace.heading', { count: workspaces.length }) }}</strong>
        <button type="button" class="ws-new-btn" @click="handleCreate">{{ t('workspace.newBtn') }}</button>
      </div>

      <div class="ws-list" role="listbox" :aria-label="t('workspace.listAria')">
        <div
          v-for="ws in workspaces"
          :key="ws.id"
          class="ws-row"
          :class="{ active: ws.id === activeId }"
          role="option"
          :aria-selected="ws.id === activeId"
          @click="handleSelect(ws.id)"
        >
          <span class="ws-check" aria-hidden="true">{{ ws.id === activeId ? '✓' : '' }}</span>
          <span class="ws-row-name" :title="displayWorkspaceName(ws.name)">{{ displayWorkspaceName(ws.name) }}</span>
          <div class="ws-row-actions">
            <button
              type="button"
              class="ws-row-btn"
              :title="t('workspace.renameTitle')"
              :aria-label="t('workspace.renameAria', { name: displayWorkspaceName(ws.name) })"
              @click.stop="handleRename(ws.id)"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
            <button
              type="button"
              class="ws-row-btn danger"
              :disabled="workspaces.length <= 1"
              :title="workspaces.length <= 1 ? t('workspace.deleteDisabledTitle') : t('workspace.deleteTitle')"
              :aria-label="t('workspace.deleteAria', { name: displayWorkspaceName(ws.name) })"
              @click.stop="handleDelete(ws.id)"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6M14 11v6" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ws-switcher {
  position: relative;
  flex-shrink: 0;
}

.ws-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 10px 0 11px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #e2e8f0;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.ws-trigger:hover:not(:disabled),
.ws-trigger.open:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  border-color: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

.ws-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ws-icon {
  opacity: 0.8;
  flex-shrink: 0;
}

.ws-name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-chevron {
  opacity: 0.7;
  flex-shrink: 0;
  transition: transform 0.16s ease;
}

.ws-trigger.open .ws-chevron {
  transform: rotate(180deg);
}

.ws-popover {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: 264px;
  background: var(--bg-surface);
  color: var(--text-primary);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-modal);
  padding: 10px;
  z-index: 200;
}

.ws-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 8px;
  border-bottom: 1px solid var(--border-subtle);
  margin-bottom: 6px;
}

.ws-popover-head strong {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.ws-new-btn {
  border: 1px solid var(--border-strong);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.ws-new-btn:hover {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}

.ws-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 280px;
  overflow-y: auto;
}

.ws-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 0.14s ease;
}

.ws-row:hover {
  background: var(--bg-subtle);
}

.ws-row.active {
  background: var(--accent-soft);
}

.ws-check {
  width: 14px;
  flex-shrink: 0;
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--accent);
  text-align: center;
}

.ws-row-name {
  flex: 1;
  min-width: 0;
  font-size: 0.84rem;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.ws-row.active .ws-row-name {
  font-weight: 600;
  color: var(--accent);
}

.ws-row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.ws-row-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.14s ease, color 0.14s ease;
}

.ws-row-btn:hover:not(:disabled) {
  background: var(--bg-muted);
  color: var(--text-primary);
}

.ws-row-btn.danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.14);
  color: #ef4444;
}

.ws-row-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .ws-name {
    max-width: 96px;
  }
  .ws-popover {
    left: auto;
    right: 0;
  }
}
</style>
