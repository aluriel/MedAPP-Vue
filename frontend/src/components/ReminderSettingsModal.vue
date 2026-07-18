<template>
  <div class="reminder-overlay" :class="{ 'is-open': show }" @click.self="$emit('close')">
    <div class="reminder-modal">
      <div class="reminder-modal-header">
        <h2 class="reminder-modal-title">Hatırlatma Bildirimleri</h2>
        <button class="help-close-btn" aria-label="Kapat" @click="$emit('close')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
      <div class="reminder-modal-body">
        <p class="bulk-hint">
          Görev saatlerinde telefonuna bildirim almak için
          <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy</a>
          uygulamasını kur ve aşağıya kendine özel bir konu (topic) adı gir. Aynı konuya
          uygulamadan abone ol.
        </p>

        <div class="form-field">
          <label class="form-label">Bildirimler</label>
          <div class="form-type-toggle">
            <button type="button" class="type-btn" :class="{ 'type-btn--active': form.enabled }" @click="form.enabled = true">Açık</button>
            <button type="button" class="type-btn" :class="{ 'type-btn--active': !form.enabled }" @click="form.enabled = false">Kapalı</button>
          </div>
        </div>

        <div class="form-field">
          <label class="form-label" for="ntfyTopic">ntfy Konu Adı</label>
          <input id="ntfyTopic" v-model.trim="form.ntfy_topic" class="form-input" type="text" placeholder="ör. medapp-serhat-8k2j" />
        </div>

        <div class="form-field">
          <label class="form-label">Kaç Dakika Önce</label>
          <div class="form-recurrence-toggle">
            <button
              v-for="opt in leadOptions"
              :key="opt"
              type="button"
              class="recurrence-btn"
              :class="{ 'recurrence-btn--active': form.lead_minutes === opt }"
              @click="form.lead_minutes = opt"
            >{{ opt === 0 ? 'Tam saatinde' : `${opt} dk` }}</button>
          </div>
        </div>

        <div class="form-field">
          <label class="form-label" for="ntfyBaseUrl">Sunucu Adresi (isteğe bağlı)</label>
          <input id="ntfyBaseUrl" v-model.trim="form.ntfy_base_url" class="form-input" type="text" placeholder="https://ntfy.sh" />
        </div>

        <div class="form-field">
          <label class="form-label">Bu Cihazda Push Bildirimleri</label>
          <p v-if="pushStatus === 'unsupported'" class="bulk-hint">
            Bu tarayıcı push bildirimlerini desteklemiyor. iPhone'da önce uygulamayı
            ana ekrana eklemen gerekiyor (Paylaş → Ana Ekrana Ekle).
          </p>
          <template v-else>
            <button
              type="button"
              class="btn btn--ghost"
              :disabled="pushBusy"
              @click="handleTogglePush"
            >{{ pushStatus === 'subscribed' ? 'Bu cihazda kapat' : 'Bu cihazda aç' }}</button>
            <p class="reminder-test-feedback" :class="{ 'reminder-test-feedback--ok': pushStatus === 'subscribed' }">
              {{ pushStatus === 'subscribed' ? 'Bu cihazda etkin' : 'Bu cihazda etkin değil' }}
            </p>
            <p v-if="pushError" class="reminder-test-feedback reminder-test-feedback--err">{{ pushError }}</p>
          </template>
        </div>

        <div class="form-actions">
          <button type="button" class="btn btn--ghost" :disabled="!canTest || testing" @click="handleTest">
            {{ testing ? 'Gönderiliyor…' : 'Test Bildirimi Gönder' }}
          </button>
        </div>
        <p v-if="testResult === 'ok'" class="reminder-test-feedback reminder-test-feedback--ok">Gönderildi — telefonunu kontrol et.</p>
        <p v-else-if="testResult === 'err'" class="reminder-test-feedback reminder-test-feedback--err">Gönderilemedi. Konu adını ve sunucu adresini kontrol et.</p>

        <div class="form-actions">
          <button type="button" class="btn btn--primary" :disabled="saving" @click="handleSave">Kaydet</button>
          <button type="button" class="btn btn--ghost" @click="$emit('close')">İptal</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { useReminderStore } from '../stores/reminders';
import { getPushSubscriptionStatus, subscribeToPush, unsubscribeFromPush } from '../lib/push';

const props = defineProps({ show: Boolean });
const emit  = defineEmits(['close']);
const store = useReminderStore();

const leadOptions = [0, 5, 10, 15, 30];
const form = reactive({ ntfy_topic: '', ntfy_base_url: '', enabled: false, lead_minutes: 0 });
const testing    = ref(false);
const testResult = ref(null);
const saving      = ref(false);

const pushStatus = ref('unsupported'); // 'unsupported' | 'unsubscribed' | 'subscribed'
const pushBusy    = ref(false);
const pushError   = ref('');

const canTest = computed(() => Boolean(form.ntfy_topic) || pushStatus.value === 'subscribed');

watch(() => props.show, async val => {
  if (!val) return;
  testResult.value = null;
  pushError.value = '';
  await store.loadSettings();
  Object.assign(form, store.settings);
  pushStatus.value = await getPushSubscriptionStatus();
});

async function handleTest() {
  testing.value = true;
  testResult.value = null;
  try {
    await store.sendTest({ topic: form.ntfy_topic, ntfy_base_url: form.ntfy_base_url });
    testResult.value = 'ok';
  } catch {
    testResult.value = 'err';
  } finally {
    testing.value = false;
  }
}

async function handleTogglePush() {
  pushBusy.value = true;
  pushError.value = '';
  try {
    if (pushStatus.value === 'subscribed') {
      await unsubscribeFromPush();
      pushStatus.value = 'unsubscribed';
    } else {
      await subscribeToPush();
      pushStatus.value = 'subscribed';
    }
  } catch (err) {
    pushError.value = err.message === 'permission-denied'
      ? 'Push izni reddedildi, tarayıcı ayarlarından değiştirebilirsin.'
      : 'Push açılamadı, tekrar dene.';
  } finally {
    pushBusy.value = false;
  }
}

async function handleSave() {
  saving.value = true;
  try {
    await store.saveSettings({ ...form });
    emit('close');
  } finally {
    saving.value = false;
  }
}
</script>
