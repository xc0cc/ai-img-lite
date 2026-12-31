import { reactive, ref } from 'vue'

const toasts = reactive([])
const activeDialog = ref(null)
let toastSeq = 0
const timers = new Map()

export function dismissToast(id, { invokeDismiss = true } = {}) {
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
  const idx = toasts.findIndex(item => item.id === id)
  if (idx >= 0) {
    const [removed] = toasts.splice(idx, 1)
    if (invokeDismiss && typeof removed?.onDismiss === 'function') {
      removed.onDismiss()
    }
  }
}

export function triggerToastAction(id) {
  const item = toasts.find(entry => entry.id === id)
  const action = item?.onAction
  dismissToast(id, { invokeDismiss: false })
  if (typeof action === 'function') action()
}

export function toast(message, type = 'info', duration = 3200, options = {}) {
  const text = String(message || '').trim()
  if (!text) return null
  const id = ++toastSeq
  toasts.push({
    id,
    text,
    type,
    actionLabel: options?.actionLabel || '',
    onAction: typeof options?.onAction === 'function' ? options.onAction : null,
    onDismiss: typeof options?.onDismiss === 'function' ? options.onDismiss : null,
  })
  while (toasts.length > 4) {
    dismissToast(toasts[0].id)
  }
  if (duration > 0) {
    const timer = setTimeout(() => dismissToast(id), duration)
    timers.set(id, timer)
  }
  return id
}

export const notify = {
  info: (msg, duration = 3200) => toast(msg, 'info', duration),
  success: (msg, duration = 3000) => toast(msg, 'success', duration),
  warning: (msg, duration = 4200) => toast(msg, 'warning', duration),
  error: (msg, duration = 5000) => toast(msg, 'error', duration),
  undo: (msg, onUndo, { duration = 5500, actionLabel = '撤销', onExpire } = {}) =>
    toast(msg, 'info', duration, { actionLabel, onAction: onUndo, onDismiss: onExpire }),
}

export function confirmDialog({
  title = '确认操作',
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    if (activeDialog.value) {
      activeDialog.value.resolve(activeDialog.value.kind === 'confirm' ? false : null)
    }
    activeDialog.value = {
      kind: 'confirm',
      title,
      message,
      confirmText,
      cancelText,
      danger,
      resolve,
    }
  })
}

export function promptDialog({
  title = '请输入',
  message = '',
  placeholder = '',
  defaultValue = '',
  confirmText = '确定',
  cancelText = '取消',
} = {}) {
  return new Promise((resolve) => {
    if (activeDialog.value) {
      activeDialog.value.resolve(activeDialog.value.kind === 'confirm' ? false : null)
    }
    activeDialog.value = {
      kind: 'prompt',
      title,
      message,
      placeholder,
      value: String(defaultValue ?? ''),
      confirmText,
      cancelText,
      resolve,
    }
  })
}

export function resolveActiveDialog(confirmed) {
  const current = activeDialog.value
  if (!current) return
  activeDialog.value = null
  if (current.kind === 'confirm') {
    current.resolve(Boolean(confirmed))
  } else {
    current.resolve(confirmed ? current.value : null)
  }
}

export function useFeedbackState() {
  return {
    toasts,
    activeDialog,
    dismissToast,
    triggerToastAction,
    resolveActiveDialog,
  }
}
