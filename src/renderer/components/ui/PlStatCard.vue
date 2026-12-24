<template>
  <div class="pl-stat-card" :class="tone ? `tone-${tone}` : ''" tabindex="0" role="group" :aria-label="`${label} ${value}`">
    <div v-if="icon" class="stat-icon" aria-hidden="true">
      <component :is="icon" :size="19" :stroke-width="1.8" />
    </div>
    <div class="stat-body">
      <span class="stat-value pl-tabular">{{ value }}</span>
      <span class="stat-label">{{ label }}</span>
      <span v-if="note" class="stat-note">{{ note }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  label: string
  value: string | number
  note?: string
  icon?: Component
  tone?: 'primary' | 'success' | 'warning' | 'danger' | 'neutral'
}>()
</script>

<style scoped>
.pl-stat-card {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 15px 18px;
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
  box-shadow: var(--pl-shadow-xs);
  transition: border-color .15s ease, box-shadow .15s ease, transform .15s ease;
}
.pl-stat-card:hover {
  border-color: var(--pl-border-strong);
  box-shadow: var(--pl-shadow-card);
  transform: translateY(-1px);
}
.stat-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--pl-radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
}
.tone-success .stat-icon { background: var(--pl-success-soft); color: var(--pl-success); }
.tone-warning .stat-icon { background: var(--pl-warning-soft); color: var(--pl-warning); }
.tone-danger .stat-icon { background: var(--pl-danger-soft); color: var(--pl-danger); }
.tone-neutral .stat-icon { background: var(--pl-surface-subtle); color: var(--pl-text-secondary); }
.stat-body { display: flex; flex-direction: column; min-width: 0; }
.stat-value {
  font-size: 20px;
  font-weight: 700;
  color: var(--pl-text);
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.stat-label {
  margin-top: 2px;
  font-size: var(--pl-font-xs);
  font-weight: 600;
  color: var(--pl-text-secondary);
}
.stat-note {
  margin-top: 2px;
  font-size: 11px;
  color: var(--pl-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
