import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '../lib/api';

export const useReminderStore = defineStore('reminders', () => {
  const settings = ref({ ntfy_topic: '', ntfy_base_url: '', enabled: false, lead_minutes: 0 });
  const loading  = ref(false);
  const saving   = ref(false);

  async function loadSettings() {
    loading.value = true;
    try {
      settings.value = await api.get('/reminder-settings');
    } finally {
      loading.value = false;
    }
  }

  async function saveSettings(fields) {
    saving.value = true;
    try {
      settings.value = await api.patch('/reminder-settings', fields);
    } finally {
      saving.value = false;
    }
  }

  async function sendTest({ topic, ntfy_base_url } = {}) {
    await api.post('/reminder-settings/test', {
      topic: topic ?? settings.value.ntfy_topic,
      ntfy_base_url: ntfy_base_url ?? settings.value.ntfy_base_url,
    });
  }

  return { settings, loading, saving, loadSettings, saveSettings, sendTest };
});
