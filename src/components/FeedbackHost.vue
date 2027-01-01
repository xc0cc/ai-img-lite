<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useFeedbackState } from '../composables/useFeedback.js'
import { t } from '../i18n/index.js'

const { toasts, activeDialog, dismissToast, triggerToastAction, resolveActiveDialog } = useFeedbackState()
const inputRef = ref(null)
const confirmBtnRef = ref(null)

watch(activeDialog, async (dialog) => {
  if (!dialog) return
  await nextTick()
  if (dialog.kind === 'prompt') {
    inputRef.value?.focus()
    inputRef.value?.select()
  } else {
    confirmBtnRef.value?.focus()
  }
})

function onKeydown(e) {
  if (!activeDialog.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    resolveActiveDialog(false)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <div class="toast-stack" aria-live="polite" aria-atomic="false">
    <div
      v-for="item in toasts"
      :key="item.id"
      class="toast-item"
      :class="`toast-${item.type}`"
      role="status"
    >
      <span class="toast-dot" aria-hidden="true"></span>
      <span class="toast-text">{{ item.text }}</span>
      <button
        v-if="item.actionLabel"
        type="button"
        class="toast-action"
        @click="triggerToastAction(item.id)"
      >{{ item.actionLabel }}</button>
      <button
        type="button"
        class="toast-close"
        :aria-label="t('feedback.closeToastAria')"
        @click="dismissToast(item.id)"
      >×</button>
    </div>
  </div>

  <div
    v-if="activeDialog"
    class="feedback-dialog-overlay"
    @click.self="resolveActiveDialog(false)"
  >
    <div
      class="feedback-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="activeDialog.title"
    >
      <h3 class="feedback-dialog-title">{{ activeDialog.title }}</h3>
      <p v-if="activeDialog.message" class="feedback-dialog-msg">{{ activeDialog.message }}</p>
      <div v-if="activeDialog.kind === 'prompt'" class="form-group feedback-dialog-input">
        <input
          ref="inputRef"
          v-model="activeDialog.value"
          :placeholder="activeDialog.placeholder"
          @keyup.enter="resolveActiveDialog(true)"
        />
      </div>
      <div class="feedback-dialog-actions">
        <button
          type="button"
          class="btn btn-secondary"
          @click="resolveActiveDialog(false)"
        >
          {{ activeDialog.cancelText }}
        </button>
        <button
          ref="confirmBtnRef"
          type="button"
          class="btn"
          :class="activeDialog.danger ? 'btn-danger' : 'btn-primary'"
          @click="resolveActiveDialog(true)"
        >
          {{ activeDialog.confirmText }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  top: 72px;
  right: 20px;
  z-index: 1500;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(380px, calc(100vw - 32px));
  pointer-events: none;
}
.toast-item {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  color: var(--text-primary);
  font-size: 0.82rem;
  line-height: 1.45;
  box-shadow: var(--shadow-md);
}
.toast-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 5px;
  flex-shrink: 0;
  background: var(--info);
}
.toast-success .toast-dot { background: var(--success); }
.toast-warning .toast-dot { background: var(--warning); }
.toast-error .toast-dot { background: var(--danger); }
.toast-success { border-color: rgba(22, 163, 74, 0.28); }
.toast-warning { border-color: rgba(217, 119, 6, 0.32); }
.toast-error { border-color: rgba(220, 38, 38, 0.32); }
.toast-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.toast-action {
  border: 0;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-size: 0.74rem;
  font-weight: 600;
  padding: 2px 8px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.14s ease, color 0.14s ease;
}
.toast-action:hover {
  background: var(--accent);
  color: #fff;
}
.toast-close {
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
  flex-shrink: 0;
}
.toast-close:hover { color: var(--text-primary); }

.feedback-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 1600;
  background: rgba(9, 11, 16, 0.56);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.feedback-dialog {
  width: min(420px, 94vw);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 15px;
  padding: 20px 22px;
  box-shadow: var(--shadow-modal);
}
.feedback-dialog-title {
  font-size: 1rem;
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 8px;
}
.feedback-dialog-msg {
  font-size: 0.84rem;
  color: var(--text-secondary);
  line-height: 1.55;
  margin-bottom: 14px;
}
.feedback-dialog-input {
  margin-bottom: 16px;
}
.feedback-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
