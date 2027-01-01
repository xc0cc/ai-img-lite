<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { t } from '../i18n/index.js'

const props = defineProps({
  logs: { type: Array, required: true },
  processing: { type: Boolean, default: false },
})

const emit = defineEmits(['clear'])

const expanded = ref(false)
const panelRef = ref(null)
const now = ref(Date.now())
let tickTimer = null

watch(() => props.logs.length, (len) => {
  if (!len) expanded.value = false
})

async function toggleExpanded() {
  if (!props.logs.length) return
  expanded.value = !expanded.value
  if (expanded.value) {
    await nextTick()
    panelRef.value?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }
}

const reversedLogs = computed(() => [...props.logs].reverse())

const stats = computed(() => {
  let success = 0
  let failed = 0
  let active = 0
  let durationSum = 0
  let durationCount = 0
  for (const l of props.logs) {
    if (l.status === 'success') {
      success++
      if (typeof l.durationMs === 'number' && Number.isFinite(l.durationMs) && l.durationMs >= 0) {
        durationSum += l.durationMs
        durationCount++
      }
    } else if (l.status === 'failed') {
      failed++
    } else {
      active++
    }
  }
  return {
    success,
    failed,
    active,
    avgDurationMs: durationCount > 0 ? durationSum / durationCount : null,
  }
})

function stopTicker() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

watch(() => stats.value.active > 0, (hasActive) => {
  if (hasActive) {
    now.value = Date.now()
    if (!tickTimer) {
      tickTimer = setInterval(() => {
        now.value = Date.now()
      }, 1000)
    }
  } else {
    stopTicker()
  }
}, { immediate: true })

onBeforeUnmount(stopTicker)

function statusLabel(status) {
  if (status === 'processing' || status === 'retrying' || status === 'success' || status === 'failed') {
    return t(`log.status.${status}`)
  }
  return status
}

function logTypeLabel(type) {
  if (!type || type === '首次' || type === 'Initial') return t('log.typeInitial')
  if (type === '重试' || type === 'Retry') return t('log.typeRetry')
  return type
}

function formatTime(ts) {
  if (!ts) return '-'
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatDuration(ms, live = false) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '-'
  if (live) {
    const sec = Math.floor(ms / 1000)
    if (sec < 60) return `${sec}s`
    return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`
  }
  if (ms < 59950) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  return `${Math.floor(totalSec / 60)}m ${String(totalSec % 60).padStart(2, '0')}s`
}

function logDurationText(log) {
  if (typeof log.durationMs === 'number') {
    return formatDuration(log.durationMs, false)
  }
  if ((log.status === 'processing' || log.status === 'retrying') && log.startTime) {
    return formatDuration(Math.max(0, now.value - log.startTime), true)
  }
  return '-'
}

function formatError(msg) {
  if (!msg) return '-'
  const m = msg.match(/API error (\d+): (.+)/)
  if (m) {
    try {
      const detail = JSON.parse(m[2])
      return detail.error?.message || m[2]
    } catch {
      return m[2].slice(0, 100)
    }
  }
  return msg.slice(0, 100)
}
</script>

<template>
  <div ref="panelRef" class="panel log-panel" :class="{ 'is-empty': !logs.length }">
    <div class="log-bar-head">
      <button
        type="button"
        class="log-bar-trigger"
        :aria-expanded="logs.length ? expanded : false"
        :disabled="!logs.length"
        @click="toggleExpanded"
      >
        <span class="log-bar-left">
          <span class="log-bar-title">{{ t('log.heading') }}</span>
          <span class="count-pill">{{ logs.length }}</span>
          <span v-if="!logs.length" class="log-empty-hint">{{ t('log.empty') }}</span>
          <span v-else class="log-bar-stats">
            <span v-if="stats.active" class="log-badge status-processing">{{ t('log.activeBadge', { count: stats.active }) }}</span>
            <span v-if="stats.success" class="log-badge status-success">{{ t('log.successBadge', { count: stats.success }) }}</span>
            <span v-if="stats.failed" class="log-badge status-failed">{{ t('log.failedBadge', { count: stats.failed }) }}</span>
            <span v-if="stats.avgDurationMs != null" class="log-badge status-avg">{{ t('log.avgBadge', { duration: formatDuration(stats.avgDurationMs) }) }}</span>
          </span>
        </span>
        <span v-if="logs.length" class="log-bar-expand">
          <span>{{ expanded ? t('log.collapse') : t('log.expand') }}</span>
          <svg
            class="log-chevron"
            :class="{ open: expanded }"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m18 15-6-6-6 6" />
          </svg>
        </span>
      </button>
      <button
        v-if="logs.length"
        type="button"
        class="log-clear-btn"
        :disabled="processing"
        :title="t('log.clearTitle')"
        @click="emit('clear')"
      >{{ t('common.clear') }}</button>
    </div>
    <div v-if="expanded && logs.length" class="log-table-wrap">
      <table class="log-table">
        <thead>
          <tr>
            <th>{{ t('log.colImage') }}</th>
            <th>{{ t('log.colType') }}</th>
            <th>{{ t('log.colStart') }}</th>
            <th>{{ t('log.colEnd') }}</th>
            <th>{{ t('log.colDuration') }}</th>
            <th class="log-status-col">{{ t('log.colStatus') }}</th>
            <th>HTTP</th>
            <th>{{ t('log.colRetries') }}</th>
            <th>{{ t('log.colError') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in reversedLogs" :key="l.id">
            <td class="log-name" :title="l.name">{{ l.name }}</td>
            <td>{{ logTypeLabel(l.type) }}</td>
            <td>{{ formatTime(l.startTime) }}</td>
            <td>{{ l.endTime ? formatTime(l.endTime) : '-' }}</td>
            <td>{{ logDurationText(l) }}</td>
            <td class="log-status-col">
              <span class="log-badge" :class="`status-${l.status}`">
                {{ statusLabel(l.status) }}
              </span>
            </td>
            <td>{{ l.statusCode === 0 ? t('log.networkError') : (l.statusCode || '-') }}</td>
            <td>{{ l.retryCount }}</td>
            <td class="log-error" :title="l.status === 'failed' ? formatError(l.error) : ''">
              {{ l.status === 'failed' ? formatError(l.error) : '-' }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
