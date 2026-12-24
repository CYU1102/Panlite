<template>
  <div class="pl-skeleton" :class="variant" role="status" aria-label="正在加载">
    <template v-if="variant === 'cards'">
      <div v-for="n in rows" :key="n" class="skeleton-card">
        <div class="sk-line sk-title" />
        <div class="sk-line sk-sub" />
        <div class="sk-bar" />
      </div>
    </template>
    <template v-else>
      <div v-for="n in rows" :key="n" class="skeleton-row">
        <span class="sk-avatar" />
        <div class="sk-col">
          <div class="sk-line sk-title" />
          <div class="sk-line sk-sub" />
        </div>
        <span class="sk-pill" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  rows?: number
  variant?: 'list' | 'cards'
}>(), {
  rows: 5,
  variant: 'list',
})
</script>

<style scoped>
.pl-skeleton { display: flex; flex-direction: column; gap: 10px; }
.pl-skeleton.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.skeleton-row, .skeleton-card {
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
  padding: 14px 16px;
}
.skeleton-row { display: flex; align-items: center; gap: 12px; }
.sk-col { flex: 1; display: flex; flex-direction: column; gap: 8px; }
.sk-avatar, .sk-line, .sk-bar, .sk-pill {
  background: linear-gradient(90deg, var(--pl-surface-subtle) 25%, var(--pl-hover) 50%, var(--pl-surface-subtle) 75%);
  background-size: 200% 100%;
  animation: pl-shimmer 1.4s ease-in-out infinite;
  border-radius: var(--pl-radius-xs);
}
.sk-avatar { width: 34px; height: 34px; flex-shrink: 0; border-radius: var(--pl-radius-sm); }
.sk-title { height: 14px; width: 42%; }
.sk-sub { height: 11px; width: 26%; }
.sk-pill { width: 64px; height: 22px; border-radius: 999px; flex-shrink: 0; }
.sk-bar { height: 8px; width: 100%; margin-top: 14px; }
@keyframes pl-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
</style>
