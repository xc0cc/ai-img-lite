<script setup>
import { computed, ref } from 'vue'
import { notify } from '../composables/useFeedback.js'
import { prepareUploadImagesBatch } from '../utils/image.js'
import { t } from '../i18n/index.js'

const props = defineProps({
  maxEdge: { type: Number, default: 0 },
  compact: { type: Boolean, default: false },
  loadingProgress: { type: Object, default: null },
})
const emit = defineEmits(['upload', 'update:maxEdge'])

const dragging = ref(false)
const fileInput = ref(null)
const localProgress = ref(null)

const activeProgress = computed(() => localProgress.value || props.loadingProgress)

function onDragOver(e) {
  e.preventDefault()
  dragging.value = true
}
function onDragLeave() { dragging.value = false }
function onDrop(e) {
  e.preventDefault()
  dragging.value = false
  handleFiles(Array.from(e.dataTransfer?.files || []))
}
function onFileChange(e) {
  const picked = Array.from(e.target.files || [])
  e.target.value = ''
  handleFiles(picked)
}

function onMaxEdgeChange(e) {
  emit('update:maxEdge', Number(e.target.value) || 0)
}

async function handleFiles(files) {
  const imageFiles = Array.from(files || []).filter(f => f && f.type && f.type.startsWith('image/'))
  if (!imageFiles.length) return
  localProgress.value = { done: 0, total: imageFiles.length }
  try {
    const { uploaded, compressedCount, failedCount } = await prepareUploadImagesBatch(imageFiles, {
      maxEdge: props.maxEdge,
      concurrency: 4,
      onProgress: (p) => { localProgress.value = p },
    })
    if (uploaded.length) {
      emit('upload', uploaded)
      if (compressedCount > 0) {
        notify.info(t('uploader.loadedCompressed', { total: uploaded.length, compressed: compressedCount, maxEdge: props.maxEdge }))
      }
    }
    if (failedCount > 0) {
      notify.warning(t('uploader.readFailedSkipped', { count: failedCount }))
    }
  } finally {
    localProgress.value = null
  }
}
</script>

<template>
  <div
    class="upload-zone"
    :class="{ dragging, compact, loading: Boolean(activeProgress) }"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @click="fileInput?.click()"
  >
    <template v-if="compact">
      <div class="compact-left">
        <div class="upload-icon-badge" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </div>
        <p v-if="activeProgress" class="upload-loading-text">
          {{ t('uploader.loadingProgress', { done: activeProgress.done, total: activeProgress.total }) }}
        </p>
        <p v-else>{{ t('uploader.dropMore') }}</p>
      </div>
      <div class="compact-right">
        <div class="upload-toolbar" @click.stop>
          <label class="upload-resize-option" for="upload-max-edge">
            <span>{{ t('uploader.maxEdgeShort') }}</span>
            <select id="upload-max-edge" :value="maxEdge" @change="onMaxEdgeChange">
              <option :value="0">{{ t('uploader.original') }}</option>
              <option :value="2048">≤ 2048px</option>
              <option :value="1536">≤ 1536px</option>
              <option :value="1024">≤ 1024px</option>
            </select>
          </label>
        </div>
        <p class="upload-hint">{{ t('uploader.hintCompact') }}</p>
      </div>
    </template>
    <template v-else>
      <div class="upload-icon-badge" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
      </div>
      <p v-if="activeProgress" class="upload-loading-text">
        {{ t('uploader.loadingProgress', { done: activeProgress.done, total: activeProgress.total }) }}
      </p>
      <p v-else>{{ t('uploader.dropInitial') }}</p>
      <p class="upload-hint">{{ t('uploader.hintFull') }}</p>
      <div class="upload-toolbar" @click.stop>
        <label class="upload-resize-option" for="upload-max-edge">
          <span>{{ t('uploader.maxEdgeLabel') }}</span>
          <select id="upload-max-edge" :value="maxEdge" @change="onMaxEdgeChange">
            <option :value="0">{{ t('uploader.originalNoResize') }}</option>
            <option :value="2048">{{ t('uploader.maxEdgeOption', { px: 2048 }) }}</option>
            <option :value="1536">{{ t('uploader.maxEdgeOption', { px: 1536 }) }}</option>
            <option :value="1024">{{ t('uploader.maxEdgeOption', { px: 1024 }) }}</option>
          </select>
        </label>
      </div>
    </template>
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      multiple
      hidden
      @change="onFileChange"
    />
  </div>
</template>
