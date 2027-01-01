<script setup>
import { computed } from 'vue'
import { t } from '../i18n/index.js'

const props = defineProps({
  current: { type: Number, default: 0 },
  total: { type: Number, default: 0 },
  inline: { type: Boolean, default: false },
})
const emit = defineEmits(['cancel'])

const percent = computed(() => {
  if (!props.total) return 0
  return Math.min(100, Math.round((props.current / props.total) * 100))
})
</script>

<template>
  <div v-if="total > 0 && current < total" :class="inline ? 'progress-panel progress-inline' : 'panel progress-panel'">
    <template v-if="inline">
      <span class="progress-text">{{ t('progress.processing', { current, total }) }}</span>
      <div class="progress-bar">
        <div class="progress-fill" :style="{ width: percent + '%' }"></div>
      </div>
      <span class="progress-percent">{{ percent }}%</span>
      <button type="button" class="btn btn-clear progress-cancel" @click="emit('cancel')">{{ t('common.cancel') }}</button>
    </template>
    <template v-else>
      <div class="progress-header">
        <div class="progress-meta">
          <span>{{ t('progress.processing', { current, total }) }}</span>
          <span class="progress-percent">{{ percent }}%</span>
        </div>
        <button class="btn btn-clear" @click="emit('cancel')">{{ t('common.cancel') }}</button>
      </div>
      <div class="progress-bar">
        <div class="progress-fill" :style="{ width: percent + '%' }"></div>
      </div>
    </template>
  </div>
</template>
