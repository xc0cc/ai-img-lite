<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { OPENAI_RESOLUTIONS, resolveOpenAiPixelSize } from '../utils/apiCatalog.js'
import { t } from '../i18n/index.js'

const props = defineProps({
  settings: { type: Object, required: true },
  mode: { type: String, default: 'edit' },
})

const GOOGLE_RATIOS = [
  { value: 'auto', label: 'Auto', w: 12, h: 12, dashed: true },
  { value: '1:1', label: '1:1', w: 11, h: 11 },
  { value: '16:9', label: '16:9', w: 14, h: 8 },
  { value: '9:16', label: '9:16', w: 8, h: 14 },
  { value: '4:3', label: '4:3', w: 13, h: 10 },
  { value: '3:4', label: '3:4', w: 10, h: 13 },
  { value: '3:2', label: '3:2', w: 13, h: 9 },
  { value: '2:3', label: '2:3', w: 9, h: 13 },
]

const OPENAI_SIZES = [
  { value: 'auto', label: 'Auto', titleKey: 'params.autoTitle', w: 12, h: 12, dashed: true },
  { value: '1024x1024', label: '1:1', title: '1024 × 1024', w: 11, h: 11 },
  { value: '1536x864', label: '16:9', title: '1536 × 864', w: 14, h: 8 },
  { value: '864x1536', label: '9:16', title: '864 × 1536', w: 8, h: 14 },
  { value: '1280x960', label: '4:3', title: '1280 × 960', w: 13, h: 10 },
  { value: '960x1280', label: '3:4', title: '960 × 1280', w: 10, h: 13 },
  { value: '1536x1024', label: '3:2', title: '1536 × 1024', w: 13, h: 9 },
  { value: '1024x1536', label: '2:3', title: '1024 × 1536', w: 9, h: 13 },
]

const GOOGLE_EXTRA_COMMON_RATIOS = [
  { value: '4:5', label: '4:5', w: 10, h: 12 },
  { value: '5:4', label: '5:4', w: 12, h: 10 },
  { value: '21:9', label: '21:9', w: 15, h: 7 },
]

const GOOGLE_EXTRA_STRIP_RATIOS = [
  { value: '4:1', label: '4:1', w: 16, h: 4 },
  { value: '1:4', label: '1:4', w: 4, h: 14 },
  { value: '8:1', label: '8:1', w: 16, h: 3 },
  { value: '1:8', label: '1:8', w: 3, h: 14 },
]

const GOOGLE_EXTRA_RATIOS = [...GOOGLE_EXTRA_COMMON_RATIOS, ...GOOGLE_EXTRA_STRIP_RATIOS]

const GOOGLE_QUALITIES = computed(() => [
  { value: 'auto', label: t('params.autoLabel') },
  { value: '512px', label: '512px' },
  { value: '1K', label: '1K' },
  { value: '2K', label: '2K' },
  { value: '4K', label: '4K' },
])

const OPENAI_QUALITIES = computed(() => [
  { value: 'auto', label: t('params.autoLabel'), title: t('params.qualityTitle.auto') },
  { value: 'low', label: t('params.qualityLow'), title: t('params.qualityTitle.low') },
  { value: 'medium', label: t('params.qualityMedium'), title: t('params.qualityTitle.medium') },
  { value: 'high', label: t('params.qualityHigh'), title: t('params.qualityTitle.high') },
  { value: 'xhigh', label: t('params.qualityXHigh'), title: t('params.qualityTitle.xhigh') },
  { value: 'max', label: t('params.qualityMax'), title: t('params.qualityTitle.max') },
])

const OPENAI_BACKGROUND_OPTIONS = computed(() => [
  { value: 'auto', label: t('params.bgAuto') },
  { value: 'opaque', label: t('params.bgOpaque') },
  { value: 'transparent', label: t('params.bgTransparent') },
])

const OPENAI_FORMAT_OPTIONS = computed(() => [
  { value: 'auto', label: t('params.autoLabel') },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPG' },
  { value: 'svg', label: 'SVG' },
  { value: 'gif', label: 'GIF' },
])

const OPENAI_COMPRESSION_OPTIONS = [100, 90, 80, 70]

const showOpenAiMore = ref(false)
const openAiMoreRef = ref(null)
const showOpenAiHelp = ref(false)
const openAiHelpRef = ref(null)
const showGoogleMore = ref(false)
const googleMoreRef = ref(null)

const activeGoogleExtraRatio = computed(() =>
  GOOGLE_EXTRA_RATIOS.find(item => item.value === props.settings.googleAspectRatio) || null
)

function ratioDesc(value) {
  return t(`params.ratioDesc.${value}`)
}

const googleMoreLabel = computed(() =>
  activeGoogleExtraRatio.value ? activeGoogleExtraRatio.value.label : t('params.moreRatios')
)

function toggleGoogleMore() {
  showGoogleMore.value = !showGoogleMore.value
}

function selectGoogleExtraRatio(value) {
  props.settings.googleAspectRatio = value
  showGoogleMore.value = false
}

const hasCustomOpenAiMore = computed(() =>
  (props.settings.openaiBackground && props.settings.openaiBackground !== 'auto')
  || (props.settings.openaiOutputFormat && props.settings.openaiOutputFormat !== 'auto')
  || (props.settings.openaiModeration && props.settings.openaiModeration !== 'auto')
)

const openAiMoreParts = computed(() => {
  const parts = []
  if (props.settings.openaiBackground === 'transparent') parts.push(t('params.bgTransparentShort'))
  else if (props.settings.openaiBackground === 'opaque') parts.push(t('params.bgOpaque'))
  if (props.settings.openaiOutputFormat && props.settings.openaiOutputFormat !== 'auto') {
    parts.push(String(props.settings.openaiOutputFormat).toUpperCase().replace('JPEG', 'JPG'))
  }
  if (props.settings.openaiModeration === 'low') parts.push(t('params.modLowShort'))
  return parts
})

const openAiMoreLabel = computed(() => {
  const parts = openAiMoreParts.value
  if (!parts.length) return t('params.moreBtn')
  if (parts.length === 1) return parts[0]
  return t('params.moreBtnSet', { count: parts.length })
})

const openAiMoreTitle = computed(() =>
  openAiMoreParts.value.length
    ? t('params.moreBtnTitleActive', { parts: openAiMoreParts.value.join(' · ') })
    : t('params.moreBtnTitle')
)

function toggleOpenAiMore() {
  showOpenAiMore.value = !showOpenAiMore.value
  if (showOpenAiMore.value) showOpenAiHelp.value = false
}

function toggleOpenAiHelp() {
  showOpenAiHelp.value = !showOpenAiHelp.value
  if (showOpenAiHelp.value) showOpenAiMore.value = false
}

function resetOpenAiMore() {
  props.settings.openaiBackground = 'auto'
  props.settings.openaiOutputFormat = 'auto'
  props.settings.openaiOutputCompression = 100
  props.settings.openaiModeration = 'auto'
}

function onClickOutsideOpenAiMore(e) {
  if (showOpenAiMore.value && openAiMoreRef.value && !openAiMoreRef.value.contains(e.target)) {
    showOpenAiMore.value = false
  }
  if (showOpenAiHelp.value && openAiHelpRef.value && !openAiHelpRef.value.contains(e.target)) {
    showOpenAiHelp.value = false
  }
  if (showGoogleMore.value && googleMoreRef.value && !googleMoreRef.value.contains(e.target)) {
    showGoogleMore.value = false
  }
}

function onOpenAiMoreKeydown(e) {
  if (e.key === 'Escape') {
    if (showOpenAiMore.value) showOpenAiMore.value = false
    if (showOpenAiHelp.value) showOpenAiHelp.value = false
    if (showGoogleMore.value) showGoogleMore.value = false
  }
}

watch(() => props.settings.imageParamPreset, (preset) => {
  if (preset !== 'openai') {
    showOpenAiMore.value = false
    showOpenAiHelp.value = false
  }
  if (preset !== 'google') {
    showGoogleMore.value = false
  }
})

onMounted(() => {
  document.addEventListener('pointerdown', onClickOutsideOpenAiMore)
  window.addEventListener('keydown', onOpenAiMoreKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onClickOutsideOpenAiMore)
  window.removeEventListener('keydown', onOpenAiMoreKeydown)
})

const currentProvider = computed(() =>
  props.settings.providers?.find(p => p.id === props.settings.activeProviderId)
  || props.settings.providers?.[0]
)

function setImageParamPreset(preset) {
  props.settings.imageParamPreset = preset
  const provider = currentProvider.value
  const modelId = provider?.selectedModelId || props.settings.model
  const model = provider?.models?.find(item => item.id === modelId)
  if (model) {
    model.imageParamPreset = preset
  }
}

function selectOpenAiSize(value) {
  props.settings.openaiSize = value
}

function selectOpenAiResolution(res) {
  props.settings.openaiResolution = res
}

function selectNoneSize(value) {
  if (props.mode !== 'generate') return
  props.settings.generationSize = value
}

const activeRatioItems = computed(() =>
  props.settings.imageParamPreset === 'google' ? GOOGLE_RATIOS : OPENAI_SIZES
)

const activeRatioLabel = computed(() =>
  props.settings.imageParamPreset === 'google' ? t('params.ratioLabel') : t('params.sizeLabel')
)

function isRatioActive(item) {
  if (props.settings.imageParamPreset === 'google') {
    return props.settings.googleAspectRatio === item.value
  }
  if (props.settings.imageParamPreset === 'openai') {
    return props.settings.openaiSize === item.value
  }
  return props.mode === 'generate' && props.settings.generationSize === item.value
}

function selectRatio(item) {
  if (props.settings.imageParamPreset === 'google') {
    props.settings.googleAspectRatio = item.value
  } else if (props.settings.imageParamPreset === 'openai') {
    selectOpenAiSize(item.value)
  } else {
    selectNoneSize(item.value)
  }
}

function ratioTitle(item) {
  if (props.settings.imageParamPreset === 'google') return undefined
  if (props.settings.imageParamPreset === 'none' && props.mode === 'edit') {
    return t('params.noneHint')
  }
  if (props.settings.imageParamPreset === 'openai') {
    const res = props.settings.openaiResolution || '1K'
    if (item.value === 'auto') {
      return res === '1K'
        ? t('params.autoTitle')
        : t('params.autoTitleWithRes', { res })
    }
    const px = resolveOpenAiPixelSize(item.value, res)
    return px ? `${px.replace('x', ' × ')} (${res})` : (item.titleKey ? t(item.titleKey) : item.title)
  }
  return item.titleKey ? t(item.titleKey) : item.title
}

function iconStyle(item) {
  return {
    width: `${item.w}px`,
    height: `${item.h}px`,
  }
}
</script>

<template>
  <div class="panel param-bar" role="region" :aria-label="t('params.barAria')">
    <div class="param-bar-main">
      <div class="preset-segment" role="group" :aria-label="t('params.presetGroupAria')">
        <button
          type="button"
          class="preset-seg-btn"
          :class="{ active: settings.imageParamPreset === 'none' }"
          @click="setImageParamPreset('none')"
        >{{ t('params.presetNone') }}</button>
        <button
          type="button"
          class="preset-seg-btn"
          :class="{ active: settings.imageParamPreset === 'openai' }"
          @click="setImageParamPreset('openai')"
        >OpenAI</button>
        <button
          type="button"
          class="preset-seg-btn"
          :class="{ active: settings.imageParamPreset === 'google' }"
          @click="setImageParamPreset('google')"
        >Google</button>
      </div>

      <span class="param-divider" aria-hidden="true"></span>

      <div
        class="param-chip-group"
        :class="{ 'is-disabled': settings.imageParamPreset === 'none' && mode === 'edit' }"
        role="group"
        :aria-label="activeRatioLabel"
      >
        <button
          v-for="item in activeRatioItems"
          :key="item.value"
          type="button"
          class="ratio-chip"
          :class="{ active: isRatioActive(item) }"
          :disabled="settings.imageParamPreset === 'none' && mode === 'edit'"
          :title="ratioTitle(item)"
          @click="selectRatio(item)"
        >
          <span class="ratio-icon" :class="{ dashed: item.dashed }" :style="iconStyle(item)" aria-hidden="true"></span>
          <span>{{ item.label }}</span>
        </button>
      </div>

      <span class="param-divider" aria-hidden="true"></span>

      <div class="param-preset-area">
        <Transition name="preset-swap" mode="out-in">
          <span
            v-if="settings.imageParamPreset === 'none'"
            key="none"
            class="param-none-hint"
          >{{ mode === 'edit' ? t('params.defaultEditHint') : t('params.noQualityHint') }}</span>

          <div
            v-else-if="settings.imageParamPreset === 'openai'"
            key="openai"
            class="param-preset-group"
          >
            <div class="param-chip-group" role="group" :aria-label="t('params.qualityAria')">
              <button
                v-for="q in OPENAI_QUALITIES"
                :key="q.value"
                type="button"
                class="quality-chip"
                :class="{ active: settings.openaiQuality === q.value }"
                :title="q.title"
                @click="settings.openaiQuality = q.value"
              >{{ q.label }}</button>
            </div>
            <span class="param-divider" aria-hidden="true"></span>
            <div class="param-chip-group param-res-group" role="group" :aria-label="t('params.resolutionAria')">
              <button
                v-for="res in OPENAI_RESOLUTIONS"
                :key="res"
                type="button"
                class="quality-chip"
                :class="{ active: (settings.openaiResolution || '1K') === res }"
                :title="settings.openaiSize === 'auto' ? t('params.resAutoTitle', { res }) : t('params.resTitle', { res })"
                @click="selectOpenAiResolution(res)"
              >{{ res }}</button>
            </div>
          </div>

          <div
            v-else
            key="google"
            class="param-preset-group"
          >
            <div class="param-chip-group" role="group" :aria-label="t('params.clarityAria')">
              <button
                v-for="q in GOOGLE_QUALITIES"
                :key="q.value"
                type="button"
                class="quality-chip"
                :class="{ active: settings.googleImageSize === q.value }"
                @click="settings.googleImageSize = q.value"
              >{{ q.label }}</button>
            </div>
          </div>
        </Transition>
      </div>
    </div>

    <Transition name="slot-fade" mode="out-in">
      <div v-if="settings.imageParamPreset === 'openai'" key="openai-tools" class="param-right-tools">
      <div ref="openAiMoreRef" class="openai-more-wrap">
        <button
          type="button"
          class="quality-chip openai-more-btn"
          :class="{ active: showOpenAiMore || hasCustomOpenAiMore }"
          :aria-expanded="showOpenAiMore"
          :title="openAiMoreTitle"
          @click="toggleOpenAiMore"
        >{{ openAiMoreLabel }}</button>

        <div
          v-if="showOpenAiMore"
          class="openai-more-popover"
          role="dialog"
          aria-modal="false"
          :aria-label="t('params.openaiMoreAria')"
        >
          <div class="omp-head">
            <strong>{{ t('params.openaiMoreTitle') }}</strong>
            <button v-if="hasCustomOpenAiMore" type="button" class="omp-reset" @click="resetOpenAiMore">{{ t('common.reset') }}</button>
          </div>

          <div class="omp-row">
            <label>{{ t('params.bgLabel') }}</label>
            <div class="omp-grid omp-grid-3">
              <button
                v-for="opt in OPENAI_BACKGROUND_OPTIONS"
                :key="opt.value"
                type="button"
                class="quality-chip"
                :class="{ active: (settings.openaiBackground || 'auto') === opt.value }"
                @click="settings.openaiBackground = opt.value"
              >{{ opt.label }}</button>
            </div>
            <span v-if="settings.openaiBackground === 'transparent' && settings.openaiOutputFormat === 'jpeg'" class="omp-warn">
              {{ t('params.jpgAlphaWarn') }}
            </span>
          </div>

          <div class="omp-row">
            <label>{{ t('params.formatLabel') }} <span class="omp-sub">{{ t('params.formatSub') }}</span></label>
            <div class="omp-grid omp-grid-3">
              <button
                v-for="opt in OPENAI_FORMAT_OPTIONS"
                :key="opt.value"
                type="button"
                class="quality-chip"
                :class="{ active: (settings.openaiOutputFormat || 'auto') === opt.value }"
                @click="settings.openaiOutputFormat = opt.value"
              >{{ opt.label }}</button>
            </div>
          </div>

          <div v-if="settings.openaiOutputFormat === 'webp' || settings.openaiOutputFormat === 'jpeg'" class="omp-row">
            <label>{{ t('params.compressionLabel') }}</label>
            <div class="omp-grid omp-grid-4">
              <button
                v-for="c in OPENAI_COMPRESSION_OPTIONS"
                :key="c"
                type="button"
                class="quality-chip"
                :class="{ active: (Number(settings.openaiOutputCompression) || 100) === c }"
                @click="settings.openaiOutputCompression = c"
              >{{ c }}%</button>
            </div>
          </div>

          <div class="omp-row">
            <label>{{ t('params.moderationLabel') }}</label>
            <div class="omp-grid omp-grid-2">
              <button
                type="button"
                class="quality-chip"
                :class="{ active: (settings.openaiModeration || 'auto') === 'auto' }"
                @click="settings.openaiModeration = 'auto'"
              >{{ t('params.modAuto') }}</button>
              <button
                type="button"
                class="quality-chip"
                :class="{ active: settings.openaiModeration === 'low' }"
                @click="settings.openaiModeration = 'low'"
              >{{ t('params.modLow') }}</button>
            </div>
          </div>

          <p class="omp-note">{{ t('params.openaiNoteLine1') }}<br />{{ t('params.openaiNoteLine2') }}</p>
        </div>
      </div>

      <div ref="openAiHelpRef" class="param-help-wrap">
        <button
          type="button"
          class="param-help-tip"
          :class="{ active: showOpenAiHelp }"
          :aria-expanded="showOpenAiHelp"
          :aria-label="t('params.openaiHelpAria')"
          @click="toggleOpenAiHelp"
        >?</button>
        <div
          class="param-help-popover"
          :class="{ 'is-open': showOpenAiHelp }"
          role="tooltip"
        >
          <div class="php-title">{{ t('params.openaiHelpTitle') }}</div>
          <ul class="php-list">
            <li><strong>2.5+</strong>: <span v-html="t('params.openaiHelp25')"></span></li>
            <li><strong>2.6</strong>: <span v-html="t('params.openaiHelp26')"></span></li>
            <li v-html="t('params.openaiHelpAlpha')"></li>
          </ul>
          <div class="php-foot">{{ t('params.openaiHelpFoot') }}</div>
        </div>
      </div>
      </div>

      <div v-else-if="settings.imageParamPreset === 'google'" key="google-tools" class="param-right-tools">
        <div ref="googleMoreRef" class="openai-more-wrap">
          <button
            type="button"
            class="quality-chip openai-more-btn"
            :class="{ active: showGoogleMore || Boolean(activeGoogleExtraRatio) }"
            :aria-expanded="showGoogleMore"
            :title="activeGoogleExtraRatio ? t('params.moreRatiosActiveTitle', { label: activeGoogleExtraRatio.label, desc: ratioDesc(activeGoogleExtraRatio.value) }) : t('params.moreRatiosTitle')"
            @click="toggleGoogleMore"
          >{{ googleMoreLabel }}</button>

          <div
            v-if="showGoogleMore"
            class="openai-more-popover"
            role="dialog"
            :aria-label="t('params.googleMoreAria')"
          >
            <div class="omp-head">
              <strong>{{ t('params.googleMoreTitle') }}</strong>
              <button
                v-if="activeGoogleExtraRatio"
                type="button"
                class="omp-reset"
                @click="selectGoogleExtraRatio('auto')"
              >{{ t('params.resetAuto') }}</button>
            </div>

            <div class="omp-row">
              <label>{{ t('params.commonExtras') }}</label>
              <div class="omp-grid omp-grid-3">
                <button
                  v-for="item in GOOGLE_EXTRA_COMMON_RATIOS"
                  :key="item.value"
                  type="button"
                  class="ratio-chip ratio-chip-popover"
                  :class="{ active: settings.googleAspectRatio === item.value }"
                  :title="ratioDesc(item.value)"
                  @click="selectGoogleExtraRatio(item.value)"
                >
                  <span class="ratio-icon" :style="iconStyle(item)" aria-hidden="true"></span>
                  <span>{{ item.label }}</span>
                </button>
              </div>
            </div>

            <div class="omp-row">
              <label>{{ t('params.ultraExtras') }}</label>
              <div class="omp-grid omp-grid-4">
                <button
                  v-for="item in GOOGLE_EXTRA_STRIP_RATIOS"
                  :key="item.value"
                  type="button"
                  class="ratio-chip ratio-chip-popover"
                  :class="{ active: settings.googleAspectRatio === item.value }"
                  :title="ratioDesc(item.value)"
                  @click="selectGoogleExtraRatio(item.value)"
                >
                  <span class="ratio-icon" :style="iconStyle(item)" aria-hidden="true"></span>
                  <span>{{ item.label }}</span>
                </button>
              </div>
            </div>

            <p class="omp-note">{{ t('params.googleNote') }}</p>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.param-bar {
  flex-shrink: 0;
  min-height: 52px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.param-bar-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}
.preset-segment {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  gap: 2px;
  flex-shrink: 0;
}
.preset-seg-btn {
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.preset-seg-btn:hover { color: var(--text-primary); }
.preset-seg-btn.active {
  background: var(--bg-surface);
  color: var(--accent);
  box-shadow: var(--shadow-xs);
}
.param-divider {
  width: 1px;
  height: 18px;
  background: var(--border-default);
  flex-shrink: 0;
}
.param-chip-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}
.param-preset-area {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
}
.param-preset-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.preset-swap-enter-active {
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}
.preset-swap-leave-active {
  transition: opacity 0.11s ease, transform 0.11s ease;
}
.preset-swap-enter-from {
  opacity: 0;
  transform: translateY(3px);
}
.preset-swap-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}
.slot-fade-enter-active,
.slot-fade-leave-active {
  transition: opacity 0.18s ease;
}
.slot-fade-enter-from,
.slot-fade-leave-to {
  opacity: 0;
}
.param-chip-group.is-disabled {
  opacity: 0.45;
}
.ratio-chip,
.quality-chip {
  height: 28px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 1px solid var(--border-subtle);
  border-radius: 7px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.ratio-chip:hover:not(:disabled),
.quality-chip:hover:not(:disabled) {
  border-color: var(--border-strong);
  color: var(--text-primary);
}
.ratio-chip.active,
.quality-chip.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}
.ratio-chip:disabled {
  cursor: not-allowed;
}
.ratio-icon {
  display: inline-block;
  border: 1.5px solid currentColor;
  border-radius: 2px;
  flex-shrink: 0;
  opacity: 0.85;
}
.ratio-icon.dashed {
  border-style: dashed;
}
.param-none-hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: auto;
  height: 28px;
  padding: 0 4px;
  flex-shrink: 0;
  font-size: 0.72rem;
  color: var(--text-muted);
  white-space: nowrap;
}
.param-right-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-left: auto;
}
.openai-more-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}
.openai-more-btn {
  padding: 0 8px;
  min-width: 44px;
  justify-content: center;
}
.param-help-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}
.param-help-tip {
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font: inherit;
  font-size: 0.7rem;
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: color 0.12s ease, border-color 0.12s ease, background 0.12s ease;
}
.param-help-tip:hover,
.param-help-tip.active {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--accent-soft);
}
.param-help-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 276px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-modal);
  z-index: 230;
  opacity: 0;
  visibility: hidden;
  transform: translateY(-2px);
  pointer-events: none;
  transition: opacity 0.12s ease, transform 0.12s ease, visibility 0.12s ease;
}
.param-help-wrap:hover .param-help-popover,
.param-help-wrap:focus-within .param-help-popover,
.param-help-popover.is-open {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  pointer-events: auto;
}
.php-title {
  font-size: 0.76rem;
  font-weight: 650;
  color: var(--text-primary);
  margin-bottom: 6px;
}
.php-list {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.72rem;
  line-height: 1.45;
  color: var(--text-secondary);
}
.php-list code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.68rem;
  padding: 0 3px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-primary);
}
.php-foot {
  margin-top: 7px;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
  font-size: 0.68rem;
  color: var(--text-muted);
}
.openai-more-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 280px;
  padding: 12px 13px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-modal);
  z-index: 220;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.omp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
  color: var(--text-primary);
}
.omp-reset {
  border: none;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  padding: 0;
}
.omp-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.omp-row label {
  font-size: 0.72rem;
  font-weight: 550;
  color: var(--text-secondary);
}
.omp-sub {
  font-weight: 450;
  color: var(--text-muted);
  font-size: 0.66rem;
}
.omp-grid {
  display: grid;
  gap: 4px;
}
.omp-grid-2 { grid-template-columns: repeat(2, 1fr); }
.omp-grid-3 { grid-template-columns: repeat(3, 1fr); }
.omp-grid-4 { grid-template-columns: repeat(4, 1fr); }
.omp-grid .quality-chip,
.omp-grid .ratio-chip-popover {
  width: 100%;
  justify-content: center;
}
.omp-warn {
  font-size: 0.68rem;
  color: var(--warning, #d97706);
  line-height: 1.35;
}
.omp-note {
  margin: 0;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
  font-size: 0.68rem;
  color: var(--text-muted);
  line-height: 1.4;
}

@media (max-width: 1260px) {
  .param-divider { display: none; }
}
@media (max-width: 900px) {
  .param-bar {
    flex-wrap: wrap;
    height: auto;
    min-height: auto;
  }
  .param-divider { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .preset-swap-enter-active,
  .preset-swap-leave-active,
  .slot-fade-enter-active,
  .slot-fade-leave-active {
    transition-duration: 0.01ms !important;
    transition-delay: 0ms !important;
  }
}
</style>
