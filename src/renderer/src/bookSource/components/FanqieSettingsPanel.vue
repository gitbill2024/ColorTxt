<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import SwitchToggle from "../../components/SwitchToggle.vue";
import { appAlert } from "../../services/appDialog";
import type { FanqieBackendStatus } from "@shared/fanqie/types";
import { FANQIE_SOURCE_URL } from "@shared/fanqie/types";

const status = ref<FanqieBackendStatus | null>(null);
const checking = ref(false);
const sourceEnabled = ref(true);
const statusLabel = computed(() => checking.value ? "检测中…" : ({ idle: "尚未启动", starting: "初始化中…", ready: "可用", failed: "暂不可用", stopping: "正在停止" }[status.value?.state ?? "idle"]));
async function refreshStatus() {
  checking.value = true;
  try { status.value = await window.colorTxt.fanqieStatus(); }
  catch (e) { await appAlert(e instanceof Error ? e.message : String(e)); }
  finally { checking.value = false; }
}
async function retry() {
  checking.value = true;
  try { status.value = await window.colorTxt.fanqieRetry(); }
  catch (e) { await appAlert(e instanceof Error ? e.message : String(e)); }
  finally { checking.value = false; }
}
async function toggleSource(enabled: boolean) {
  sourceEnabled.value = enabled;
  try { await window.colorTxt.bookSourceToggle(FANQIE_SOURCE_URL, enabled); }
  catch (e) { sourceEnabled.value = !enabled; await appAlert(e instanceof Error ? e.message : String(e)); }
}
onMounted(async () => {
  await refreshStatus();
  try { sourceEnabled.value = (await window.colorTxt.bookSourceGet(FANQIE_SOURCE_URL))?.enabled !== false; }
  catch { /* keep default */ }
});
</script>

<template>
  <div class="fanqieRoot">
    <div class="settingsBody">
      <div class="settingsRow">
        <div class="settingsRowMain">
          <span class="settingsLabel">在找书搜索中启用「番茄小说」</span>
          <SwitchToggle :model-value="sourceEnabled" aria-label="启用番茄小说书源" @update:model-value="toggleSource" />
        </div>
        <p class="settingsHint">无需登录即可搜索和阅读。首次使用时自动初始化，已缓存的章节可离线阅读。</p>
      </div>
      <div class="settingsRow">
        <div class="settingsRowMain">
          <span class="settingsLabel">番茄小说状态</span>
          <span class="statusBadge" :class="{ ok: status?.ok, bad: status?.state === 'failed' }">{{ statusLabel }}</span>
        </div>
        <p v-if="status?.message" class="settingsHint">{{ status.message }}</p>
        <p v-else-if="status?.state === 'idle'" class="settingsHint">开始搜索或打开未缓存章节时自动启动。</p>
        <div class="settingsRowMain">
          <button type="button" class="btn" :disabled="checking" @click="refreshStatus">刷新状态</button>
          <button type="button" class="btn" :disabled="checking" @click="retry">{{ status?.state === 'idle' ? '初始化' : '重新初始化' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fanqieRoot {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.settingsBody {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 16px;
  background-color: var(--bg);
  border-radius: 8px;
}

.settingsRow {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.settingsRowMain {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
}

.settingsRowMain--baseline {
  align-items: baseline;
}

.settingsLabel {
  font-size: 14px;
  color: var(--fg);
  white-space: nowrap;
  flex: 1 1 60%;
}

.settingsLabel.short {
  flex: 1 1 30%;
  min-width: 30%;
}

.settingsTextInput {
  box-sizing: border-box;
  flex: 1 1 0;
  min-width: 0;
  max-width: 100%;
  width: 100%;
  height: 32px;
  font-size: 13px;
}

.settingsHint {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--muted);
}

.settingsHint code {
  font-size: 11px;
}

.statusBadge {
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  color: var(--muted);
}

.statusBadge.ok {
  color: #16a34a;
  border-color: #16a34a;
}

.statusBadge.bad {
  color: #dc2626;
  border-color: #dc2626;
}
</style>
