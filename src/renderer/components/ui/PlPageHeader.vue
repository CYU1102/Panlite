<template>
  <header class="page-header pl-page-heading">
    <div class="header-info">
      <div v-if="icon" class="header-icon" aria-hidden="true">
        <component :is="icon" :size="20" :stroke-width="1.8" />
      </div>
      <div class="header-copy">
        <div class="title-row">
          <h2>{{ title }}</h2>
          <slot name="badge" />
        </div>
        <p v-if="description">{{ description }}</p>
      </div>
    </div>
    <div v-if="$slots.actions" class="header-actions">
      <slot name="actions" />
    </div>
  </header>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  title: string
  description?: string
  icon?: Component
}>()
</script>

<style scoped>
.title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
