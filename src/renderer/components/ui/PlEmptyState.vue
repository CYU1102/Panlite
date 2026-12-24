<template>
  <div class="pl-empty-state" :class="{ compact }">
    <div v-if="icon" class="empty-icon" aria-hidden="true">
      <component :is="icon" :size="compact ? 26 : 36" :stroke-width="1.6" />
    </div>
    <h3>{{ title }}</h3>
    <p v-if="description">{{ description }}</p>
    <div v-if="$slots.actions" class="empty-actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  title: string
  description?: string
  icon?: Component
  compact?: boolean
}>()
</script>

<style scoped>
.pl-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 52px 24px;
  gap: 8px;
  background: var(--pl-surface);
  border: 1px solid var(--pl-border);
  border-radius: var(--pl-radius-card);
}
.pl-empty-state.compact {
  padding: 32px 16px;
  border: 0;
  background: transparent;
}
.empty-icon {
  width: 64px;
  height: 64px;
  border-radius: var(--pl-radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--pl-primary-soft);
  color: var(--pl-primary);
  margin-bottom: 4px;
}
.compact .empty-icon {
  width: 48px;
  height: 48px;
  border-radius: var(--pl-radius-md);
}
.pl-empty-state h3 {
  margin: 0;
  font-size: var(--pl-font-md);
  font-weight: 650;
  color: var(--pl-text);
}
.pl-empty-state p {
  margin: 0;
  max-width: 380px;
  font-size: var(--pl-font-xs);
  color: var(--pl-text-secondary);
  line-height: 1.5;
}
.empty-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
</style>
