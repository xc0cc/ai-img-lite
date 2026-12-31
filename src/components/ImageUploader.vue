<script setup>
import { computed, ref } from 'vue'
import { notify } from '../composables/useFeedback.js'
import { prepareUploadImagesBatch } from '../utils/image.js'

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
        notify.info(`已载入 ${uploaded.length} 张图片，其中 ${compressedCount} 张已自动缩放至 ${props.maxEdge}px 以内`)
      }
    }
    if (failedCount > 0) {
      notify.warning(`${failedCount} 张图片读取失败，已自动跳过`)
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
          正在载入 {{ activeProgress.done }} / {{ activeProgress.total }} 张图片...
        </p>
        <p v-else>拖放图片到这里，或点击继续添加</p>
      </div>
      <div class="compact-right">
        <div class="upload-toolbar" @click.stop>
          <label class="upload-resize-option" for="upload-max-edge">
            <span>缩边</span>
            <select id="upload-max-edge" :value="maxEdge" @change="onMaxEdgeChange">
              <option :value="0">原图</option>
              <option :value="2048">≤ 2048px</option>
              <option :value="1536">≤ 1536px</option>
              <option :value="1024">≤ 1024px</option>
            </select>
          </label>
        </div>
        <p class="upload-hint">支持 Ctrl/Cmd+V 粘贴</p>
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
        正在载入 {{ activeProgress.done }} / {{ activeProgress.total }} 张图片...
      </p>
      <p v-else>拖放图片到这里，或点击选择文件</p>
      <p class="upload-hint">支持 PNG / JPG / WebP / GIF，可批量选择或直接 Ctrl/Cmd+V 粘贴</p>
      <div class="upload-toolbar" @click.stop>
        <label class="upload-resize-option" for="upload-max-edge">
          <span>上传前缩边</span>
          <select id="upload-max-edge" :value="maxEdge" @change="onMaxEdgeChange">
            <option :value="0">原图不缩放</option>
            <option :value="2048">长边 ≤ 2048px</option>
            <option :value="1536">长边 ≤ 1536px</option>
            <option :value="1024">长边 ≤ 1024px</option>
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
