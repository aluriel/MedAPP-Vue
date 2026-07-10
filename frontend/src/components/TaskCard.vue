<template>
  <li
    class="task-card"
    :class="{
      'task-card--completed':  isCompleted,
      'task-card--completing': completing,
      'task-card--confirming': confirmingDelete,
    }"
  >
    <!-- Delete confirmation banner (matches the list/sheet delete look) -->
    <div v-if="confirmingDelete" class="task-delete-confirm">
      <div class="task-delete-confirm-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
          <path d="M9 6V4h6v2"/>
        </svg>
      </div>
      <p class="task-delete-confirm-msg"><strong>{{ task.name }}</strong> silinsin mi?</p>
      <div class="task-delete-confirm-actions">
        <button class="btn-danger-sm" @click.stop="confirmDelete">Sil</button>
        <button class="btn-ghost-sm"  @click.stop="cancelDelete">İptal</button>
      </div>
    </div>

    <template v-else>
    <div class="task-row">
      <!-- Checkbox -->
      <button
        class="task-checkbox"
        :aria-label="isCompleted ? 'Tamamlanmadı olarak işaretle' : 'Tamamlandı olarak işaretle'"
        @click="handleToggle"
      >
        <svg class="checkbox-svg" viewBox="0 0 26 26">
          <circle class="checkbox-bg" r="11" cx="13" cy="13" />
          <circle class="checkbox-stroke" r="11" cx="13" cy="13" />
          <polyline class="checkbox-check" points="8,13 11.5,16.5 18,9.5" />
        </svg>
      </button>

      <!-- Task Name (contenteditable) -->
      <span
        ref="nameEl"
        class="task-name"
        contenteditable="true"
        spellcheck="false"
        @blur="saveName"
        @keydown.enter.prevent="nameEl.blur()"
        @keydown.escape="revertName"
      >{{ task.name }}</span>

      <!-- Time + recurrence, stacked in a single column -->
      <div class="task-badges">
        <!-- Time Badge (contenteditable) -->
        <span
          ref="timeEl"
          class="task-time"
          contenteditable="true"
          spellcheck="false"
          role="textbox"
          :aria-label="task.time ? `Saat: ${task.time}` : 'Saat ekle'"
          :data-empty="task.time ? undefined : 'true'"
          @focus="selectAll"
          @blur="saveTime"
          @keydown.enter.prevent="timeEl.blur()"
          @keydown.escape="revertTime"
        >{{ task.time || '' }}</span>

        <!-- Recurrence badge (hidden for plain daily tasks) -->
        <span v-if="task.recurring && task.recurrence_type !== 'daily'" class="task-recurrence-badge">{{ recurrenceLabel }}</span>
        <span v-else-if="!task.recurring" class="task-onetime-badge">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12"/>
            <line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          1×
        </span>
      </div>

      <!-- Notify toggle -->
      <button
        class="task-notify-badge"
        :class="{ 'task-notify-badge--active': task.notify }"
        :aria-pressed="!!task.notify"
        :aria-label="task.notify ? 'Bildirim açık — kapat' : 'Bildirim kapalı — aç'"
        @click="store.updateTask(task.id, { notify: !task.notify })"
      >
        <svg v-if="task.notify" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
        </svg>
        <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          <path d="M18.63 13A17.89 17.89 0 0 1 18 8"/>
          <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/>
          <path d="M18 8a6 6 0 0 0-9.33-5"/>
          <line x1="1" y1="1" x2="23" y2="23"/>
        </svg>
      </button>

      <!-- Delete -->
      <button class="task-delete" aria-label="Görevi sil" @click.stop="armDelete">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>

    <!-- Notes toggle (only shown if task has notes or notes area is open) -->
    <template v-if="task.notes || notesOpen">
      <button
        class="task-notes-toggle"
        :aria-expanded="notesOpen"
        @click="notesOpen = !notesOpen"
      >
        <span class="notes-toggle-label">{{ task.notes ? task.notes.slice(0, 50) : 'Not ekle…' }}</span>
        <svg class="notes-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      </button>
      <div class="task-notes-body" :class="{ 'is-open': notesOpen }">
        <textarea
          class="task-notes-text"
          placeholder="Not ekle…"
          :value="task.notes"
          @blur="e => store.updateTask(task.id, { notes: e.target.value })"
        ></textarea>
      </div>
    </template>
    </template>
  </li>
</template>

<script setup>
import { ref, computed, watch, onUnmounted } from 'vue';
import { useTaskStore } from '../stores/tasks';

const props = defineProps({ task: Object });
const store = useTaskStore();

const nameEl    = ref(null);
const timeEl    = ref(null);
const completing = ref(false);
const notesOpen  = ref(false);

// ── Two-step delete confirmation ────────────────────────
const confirmingDelete = ref(false);
let revertTimer = null;
let outsideHandler = null;

function armDelete() {
  confirmingDelete.value = true;
  clearTimeout(revertTimer);
  revertTimer = setTimeout(cancelDelete, 4000);
  // Cancel if the user taps anywhere else. Registered next tick so the
  // current click (which armed it) doesn't immediately cancel it.
  outsideHandler = () => cancelDelete();
  setTimeout(() => document.addEventListener('click', outsideHandler), 0);
}
function cancelDelete() {
  confirmingDelete.value = false;
  clearTimeout(revertTimer);
  if (outsideHandler) {
    document.removeEventListener('click', outsideHandler);
    outsideHandler = null;
  }
}
function confirmDelete() {
  cancelDelete();
  store.deleteTask(props.task.id);
}
onUnmounted(cancelDelete);

const isCompleted = computed(() => store.isComplete(props.task.id, store.selectedDate));

const recurrenceLabel = computed(() => {
  if (props.task.recurrence_type === 'daily')        return 'Her gün';
  if (props.task.recurrence_type === 'weekly')       return 'Her hafta';
  if (props.task.recurrence_type === 'every_n_days') return `${props.task.recurrence_interval} Gün`;
  return '';
});

async function handleToggle() {
  if (!isCompleted.value) {
    completing.value = true;
    setTimeout(() => { completing.value = false; }, 600);
  }
  await store.toggleComplete(props.task.id, store.selectedDate);
}

function saveName() {
  const val = nameEl.value?.textContent.trim();
  if (val && val !== props.task.name) store.updateTask(props.task.id, { name: val });
  else if (!val && nameEl.value) nameEl.value.textContent = props.task.name;
}
function revertName() {
  if (nameEl.value) nameEl.value.textContent = props.task.name;
  nameEl.value?.blur();
}

function saveTime() {
  const val = timeEl.value?.textContent.trim();
  if (val === '') {
    store.updateTask(props.task.id, { time: '' });
  } else if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
    store.updateTask(props.task.id, { time: val });
  } else {
    if (timeEl.value) timeEl.value.textContent = props.task.time || '';
  }
}
function revertTime() {
  if (timeEl.value) timeEl.value.textContent = props.task.time || '';
  timeEl.value?.blur();
}

function selectAll() {
  if (!props.task.time) return;
  const el = timeEl.value;
  if (!el) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// Keep contenteditable in sync when the store updates the task externally
watch(() => props.task.name, val => {
  if (nameEl.value && document.activeElement !== nameEl.value) nameEl.value.textContent = val;
});
watch(() => props.task.time, val => {
  if (timeEl.value && document.activeElement !== timeEl.value) timeEl.value.textContent = val || '';
});
</script>
