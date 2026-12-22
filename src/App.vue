<script setup>
import { computed, onMounted, provide, ref } from 'vue'
import AppSidebar from './components/AppSidebar.vue'
import StatusBar from './components/StatusBar.vue'
import ActionDialog from './components/ActionDialog.vue'
import LoginPanel from './components/LoginPanel.vue'
import TrendModule from './modules/trend/TrendModule.vue'
import ProductDrawer from './components/ProductDrawer.vue'
import VitalityModule from './modules/vitality/VitalityModule.vue'
import RepublishModule from './modules/republish/RepublishModule.vue'
import ArchiveModule from './modules/archive/ArchiveModule.vue'
import ShopModule from './modules/shop/ShopModule.vue'
import DataCenterModule from './modules/data/DataCenterModule.vue'
import PromotionModule from './modules/promo/PromotionModule.vue'
import AnalysisModule from './modules/analysis/AnalysisModule.vue'
import {
  hasValidSession,
  isCloudConfigReady,
  readCloudConfig,
  refreshSession,
  signIn,
  signOut,
} from './services/supabaseClient.js'
import { trimThumbCache } from './services/thumbCache.js'
import { fetchPending } from './services/automationApi.js'

const SESSION_KEY = 'goofish_session'

const currentTab = ref('trend')
const actionOpen = ref(false)
const actionPreset = ref({})
provide('selectTab', (tab) => {
  currentTab.value = tab
})
provide('openAction', (preset = {}) => {
  actionPreset.value = preset
  actionOpen.value = true
})
const drawerItem = ref('')
const dataRefreshKey = ref(0)
provide('openProduct', (itemId) => {
  drawerItem.value = String(itemId || '')
})
function handleProductChanged() {
  dataRefreshKey.value += 1
}
const config = ref(null)
const configError = ref('')
const session = ref(null)
const booting = ref(true)

const loggedIn = computed(() => Boolean(session.value?.accessToken))
const pendingCount = ref(0)

async function refreshPendingCount() {
  if (!loggedIn.value || !config.value) {
    pendingCount.value = 0
    return
  }
  try {
    const rows = await fetchPending(config.value, session.value, onSession)
    pendingCount.value = Array.isArray(rows) ? rows.length : 0
  } catch {
    pendingCount.value = 0
  }
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
  } catch {
    return null
  }
}

function saveSession(next) {
  session.value = next
  try {
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // W0-5：存储写满或被禁用时仍保留内存会话，不影响登录
  }
}

async function boot() {
  booting.value = true
  trimThumbCache()
  try {
    config.value = await readCloudConfig(import.meta.env.BASE_URL)
  } catch (error) {
    configError.value = error.message || '未找到 cloud-config.json'
  }
  const stored = loadSession()
  if (stored && config.value && isCloudConfigReady(config.value)) {
    session.value = stored
    if (!hasValidSession(stored)) {
      try {
        saveSession(await refreshSession(config.value, stored))
      } catch {
        saveSession(null)
      }
    }
  }
  booting.value = false
  void refreshPendingCount()
}

async function handleLogin({ email, password }) {
  const next = await signIn(config.value, email, password)
  saveSession(next)
  void refreshPendingCount()
}

async function handleLogout() {
  try {
    await signOut(config.value, session.value)
  } catch {
    // 尽力而为
  }
  saveSession(null)
}

function onSession(next) {
  saveSession(next)
}

onMounted(() => {
  void boot()
  setInterval(() => void refreshPendingCount(), 60_000)
})
</script>

<template>
  <div class="flex h-screen overflow-hidden bg-appbg">
    <div v-if="booting" class="flex flex-1 items-center justify-center text-sm text-gray-400">
      <i class="fa-solid fa-circle-notch mr-2 animate-spin" />正在加载…
    </div>

    <div v-else-if="configError" class="flex flex-1 items-center justify-center p-6">
      <div class="apple-card max-w-md text-center">
        <i class="fa-solid fa-plug-circle-xmark mb-3 text-3xl text-danger" />
        <p class="font-bold text-gray-800">云端配置缺失</p>
        <p class="mt-2 text-sm text-gray-500">{{ configError }}</p>
        <p class="mt-2 text-xs text-gray-400">请确认部署时已生成 public/cloud-config.json。</p>
      </div>
    </div>

    <LoginPanel
      v-else-if="!loggedIn"
      :ready="isCloudConfigReady(config)"
      :on-login="handleLogin"
    />

    <template v-else>
      <AppSidebar
        :current-tab="currentTab"
        :pending-count="pendingCount"
        :email="session?.user?.email || ''"
        @select="currentTab = $event"
        @logout="handleLogout"
      />
      <main class="flex-1 overflow-y-auto p-6">
        <div class="mx-auto w-full max-w-[1440px]">
          <StatusBar
            :config="config"
            :session="session"
            :on-session="onSession"
            @open-action="actionOpen = true"
          />
        </div>
        <ActionDialog
          :config="config"
          :session="session"
          :on-session="onSession"
          :open="actionOpen"
          :preset="actionPreset"
          @close="actionOpen = false"
          @saved="actionOpen = false"
        />
        <ProductDrawer
          :config="config"
          :session="session"
          :on-session="onSession"
          :open="!!drawerItem"
          :item-id="drawerItem"
          @close="drawerItem = ''"
          @changed="handleProductChanged"
        />
        <TrendModule
          v-if="currentTab === 'trend'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <VitalityModule
          v-else-if="currentTab === 'vitality'"
          :config="config"
          :session="session"
          :on-session="onSession"
          :refresh-key="dataRefreshKey"
        />
        <RepublishModule
          v-else-if="currentTab === 'republish'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <ArchiveModule
          v-else-if="currentTab === 'archive'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <ShopModule
          v-else-if="currentTab === 'shop'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <PromotionModule
          v-else-if="currentTab === 'promo'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <AnalysisModule
          v-else-if="currentTab === 'analysis'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
        <DataCenterModule
          v-else-if="currentTab === 'data'"
          :config="config"
          :session="session"
          :on-session="onSession"
        />
      </main>
    </template>
  </div>
</template>
