export const CORE_API_VERSION = 1;

export const MODULE_CATALOG = Object.freeze([
  Object.freeze({
    id: 'telemetry',
    order: 10,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '统计与额度', 'zh-TW': '統計與額度', en: 'Telemetry & Quota' }),
    description: Object.freeze({
      'zh-CN': '上下文圆环、首字延迟 TTFT、纯流式 tok/s 速度码表、单账号剩余额度、53 周用量看板、卡住提示、低额度提醒与自动压缩阈值。',
      'zh-TW': '上下文圓環、首字延遲 TTFT、純流式 tok/s 速度碼表、單帳號剩餘額度、53 週用量看板、卡住提示、低額度提醒與自動壓縮閾值。',
      en: 'Context ring, TTFT, pure decode tok/s dial, single-account quota countdowns, 53-week usage dashboard, stall hint, low-quota alerts, and auto-compact threshold.'
    }),
    settingsKeys: Object.freeze([
      'overviewRange', 'contextRing', 'speedStats', 'tokenUnit', 'currency',
      'composerIndicatorTone', 'composerIndicatorCompact', 'composerQuota', 'composerQuotaWindow',
      'composerCachePill', 'cacheKeepAlive', 'cacheKeepAliveMinQuotaPercent', 'cacheKeepAliveMinTokens', 'cacheKeepAliveMaxPings', 'cacheKeepAliveMaxSessions', 'cacheHotCompactMinTokens', 'cacheHotCompactMaxSessions',
      'imageCompact', 'imageCompactMaxEdge', 'imageCompactDedupRead', 'payloadWarnMb', 'autoCompactTokens',
      'progress', 'overviewQuota', 'subagentTelemetry', 'timing', 'toolDetails',
      'stallHintMinutes', 'lowQuotaAlertPercent', 'errorExplain'
    ]),
    clientHelpers: Object.freeze(['dashboard.mjs', 'cache.mjs', 'account-helpers.mjs']),
    clientScripts: Object.freeze(['calendar-vendor.js']),
    dataFiles: Object.freeze(['pricing.json', 'fx-rate.json', 'quota-samples.json', 'account-timeline.json'])
  }),
  Object.freeze({
    id: 'chat-flow',
    order: 20,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '对话交互增强', 'zh-TW': '對話互動增強', en: 'Chat Flow Enhancements' }),
    description: Object.freeze({
      'zh-CN': '灵活移动会话所属项目、/btw 侧边子对话树、原位消息编辑、行内图片胶囊、分支会话、复制 Markdown、/goal 目标栏、代码块折叠与行内 Diff。',
      'zh-TW': '靈活移動會話所屬專案、/btw 側邊子對話樹、原位訊息編輯、行內圖片膠囊、分支會話、複製 Markdown、/goal 目標欄、程式碼塊摺疊與行內 Diff。',
      en: 'Flexible project move, nested /btw side-chat tree, in-place message editing, inline image chips, branching, Markdown copy, /goal bar, code folding, and inline diff.'
    }),
    settingsKeys: Object.freeze([
      'compact', 'keepTurnOutline', 'keepOverviewOpen', 'pinOverview', 'responseBranch',
      'conversationMove', 'btwSubtree',
      'copySessionMarkdown', 'messageEdit', 'inlineImages', 'goalBar', 'prefixLock',
      'stageUpdates', 'efficientIO', 'pragmaticCoding', 'effortSlider',
      'effortMemory', 'codeBlockFold', 'railHoverOutline', 'inlineStepDiff',
      'omniViewer', 'linkTarget', 'quickContextMenu', 'contextLimit',
      'longPasteMode', 'longPasteThreshold', 'docCompact', 'docCompactInlineChars', 'hdImagePaste',
      'queueReorder', 'chatModeBeta', 'homeStudio'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['native-inline-images.js', 'prism-workbench.js', 'native-chat-tree.js', 'native-long-paste.js', 'native-hd-image-paste.js', 'native-queue-reorder.js', 'native-reply-chips.js']),
    // Include the retired translation cache when users explicitly purge data from older installs.
    dataFiles: Object.freeze(['chat-flow-tree.json', 'goals.json', 'ai-providers.json', 'thinking-translate-cache.json', 'hd-paste', 'doc-compact'])
  }),
  Object.freeze({
    id: 'workspace-nav',
    order: 30,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '工作区与会话导航', 'zh-TW': '工作區與會話導覽', en: 'Workspace & Navigation' }),
    description: Object.freeze({
      'zh-CN': '右侧辅助侧栏文件树、输入框 Git 状态胶囊、历史会话全文搜索、项目置顶、优先事项铃铛与「诊断」页签（会话找回、MCP 开关、升级守护）。',
      'zh-TW': '右側輔助側欄檔案樹、輸入框 Git 狀態膠囊、歷史會話全文搜尋、專案置頂、優先事項鈴鐺與「診斷」頁籤（會話找回、MCP 開關、升級守護）。',
      en: 'Side-panel File Tree, composer Git pill, full-text session search, project pinning, active-sessions bell, and a Diagnostics tab (conversation recovery, MCP switches, update guard).'
    }),
    settingsKeys: Object.freeze([
      'auxFileTree', 'gitStatusPill', 'fileContextMenu', 'externalEditor',
      'sessionSearch', 'sessionSearchShortcut', 'sidebarProjectPin', 'sidebarDrawerCards',
      'sidebarProjectLimit', 'sidebarFocusBell', 'priorityWindow',
      'priorityMaxItems', 'priorityVisibleRows', 'taskbarBadge', 'agyFast', 'upgradeGuard'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['aux-file-tree.js', 'sidebar-drawers.js']),
    dataFiles: Object.freeze(['priority.json', 'recent-workspaces.json'])
  }),
  Object.freeze({
    id: 'i18n',
    order: 40,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '多语言与市场汉化', 'zh-TW': '多語言與市場漢化', en: 'Localization & Marketplace i18n' }),
    description: Object.freeze({
      'zh-CN': '客户端常用原生菜单简繁粤英日韩本地化、Swarm 面板汉化与插件市场英文描述自动翻译。',
      'zh-TW': '客戶端常用原生選單簡繁粵英日韓本地化、Swarm 面板漢化與外掛市場英文描述自動翻譯。',
      en: 'Multilingual UI localization, Swarm board translation, and automatic Marketplace catalog translation.'
    }),
    settingsKeys: Object.freeze(['language', 'marketplaceTranslate']),
    clientHelpers: Object.freeze(['zh-tw.mjs']),
    clientScripts: Object.freeze(['ja-locale.js', 'ko-locale.js', 'native-i18n.js']),
    dataFiles: Object.freeze(['marketplace-i18n-cache.json'])
  }),
  Object.freeze({
    id: 'memory-guard',
    order: 45,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '内存加速与守护', 'zh-TW': '記憶體加速與守護', en: 'Memory Booster & Guard' }),
    description: Object.freeze({
      'zh-CN': '输入框下方内存胶囊、无主孤儿进程安全清理、闲置数据库 WAL 归并、省电降帧与专属内存优化面板。',
      'zh-TW': '輸入框下方記憶體膠囊、無主孤兒行程安全清理、閒置資料庫 WAL 歸併、省電降幀與專屬記憶體最佳化面板。',
      en: 'Under-composer memory pill, safe orphan-process reaper, idle SQLite WAL checkpointing, eco animation mode, and dedicated Memory panel.'
    }),
    settingsKeys: Object.freeze([
      'memoryOrb', 'memoryOrbUnit', 'memoryEcoCss', 'memoryAutoCleanConsole'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['memory-orb.js'])
  }),
  Object.freeze({
    id: 'optics',
    order: 50,
    defaultInstalled: false,
    category: 'optional-pack',
    displayName: Object.freeze({ 'zh-CN': '主题', 'zh-TW': '主題', en: 'Themes' }),
    description: Object.freeze({
      'zh-CN': '4 款精选深浅双模高定主题与自定义高清壁纸引擎，支持智能图片取色并一键换装全局毛玻璃外观。',
      'zh-TW': '4 款精選深淺雙模高定主題與自訂高清壁紙引擎，支援智慧圖片取色並一鍵換裝全域毛玻璃外觀。',
      en: 'Curated light/dark adaptive themes and custom HD wallpaper engine with automatic palette extraction.'
    }),
    settingsKeys: Object.freeze([
      'userBubbleTint', 'userBubblePreset', 'userBubbleColor',
      'themePalette', 'wallpaperOpacity', 'wallpaperBlur', 'wallpaperSwatch', 'wallpaperFit', 'wallpaperPosY',
      'lightThemePreset', 'accentTone', 'cornerStyle',
      'codeFont', 'codeLigatures', 'fontSmoothing', 'ambientIntensity', 'sidebarCompact',
      'sidebarNavFold', 'sidebarTitleMarquee', 'composerRestyle', 'placeholderStyle', 'logoInk',
      'motionLevel', 'targetFps', 'contextStyle', 'smoothCaret',
      'scrollBottomMotion', 'streamInk', 'convAura', 'prismRim', 'composerBeamGlow',
      'homeRipple', 'mascotMode'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['prism-optics.js']),
    dataFiles: Object.freeze(['optics-wallpaper.json'])
  }),
  Object.freeze({
    id: 'live-burn',
    order: 55,
    defaultInstalled: false,
    category: 'optional-pack',
    displayName: Object.freeze({ 'zh-CN': '更牛逼的消耗量', 'zh-TW': '更牛逼的消耗量', en: 'Live Burn Meter' }),
    description: Object.freeze({
      'zh-CN': '概览 3 张核心卡片实时吐字跳动与微小数高亮，支持单笔精确结算赛博暴击粒子与同主机后台会话亚秒同步。',
      'zh-TW': '概覽 3 張核心卡片即時吐字跳動與微小數高亮，支援單筆精確結算賽博暴擊粒子與同主機背景會話亞秒同步。',
      en: 'Real-time streaming burn counters with micro-decimal digits on the 3 Overview cards, settled cyber crit particles, and sub-second background session sync.'
    }),
    settingsKeys: Object.freeze(['liveBurnEnabled', 'liveBurnMode', 'liveBurnMicroDecimals', 'liveBurnBackgroundSync']),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['live-burn.js']),
    dataFiles: Object.freeze([])
  }),
  Object.freeze({
    id: 'pet-bot',
    order: 58,
    defaultInstalled: false,
    category: 'optional-pack',
    displayName: Object.freeze({ 'zh-CN': '桌面宠物', 'zh-TW': '桌面寵物', en: 'Desktop Pet' }),
    description: Object.freeze({
      'zh-CN': '常驻桌面的像素小狗，支持随时对话、查看已连接窗口的任务进度并及时提醒。',
      'zh-TW': '常駐桌面的像素小狗，支援隨時對話、查看已連線視窗的任務進度並及時提醒。',
      en: 'A pixel puppy on your desktop for quick chat, tracking connected windows, and timely task alerts.'
    }),
    settingsKeys: Object.freeze([
      'petBotEnabled', 'petVisible', 'petScale', 'petWorkspaceDir', 'petModel',
      'petNotifyMode', 'petQuietFrom', 'petQuietTo',
      'petMaxProactivePerDay', 'petAllowAllOps'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['pet-bot.js']),
    dataFiles: Object.freeze(['pet-bridge.json', 'pet-state.json', 'pet-workspace'])
  }),
  Object.freeze({
    id: 'mobile-link',
    order: 59,
    defaultInstalled: false,
    category: 'optional-pack',
    displayName: Object.freeze({ 'zh-CN': '手机连接', 'zh-TW': '手機連線', en: 'Mobile Link' }),
    description: Object.freeze({
      'zh-CN': '通过 BaoCode 手机 App 扫码或局域网发现配对，随时在手机端查看与操控本机及 SSH 项目对话。',
      'zh-TW': '透過 BaoCode 手機 App 掃碼或區域網路發現配對，隨時在手機端檢視與操控本機及 SSH 專案對話。',
      en: 'Pair with the BaoCode mobile app via QR code or LAN discovery to view and control local and SSH project sessions from your phone.'
    }),
    settingsKeys: Object.freeze([
      'mobileLinkEnabled', 'mobileLinkRelayMode', 'mobileLinkDirectPort',
      'mobileLinkRelays', 'mobileLinkPublicAddress', 'mobileLinkDiscoverable',
      'mobileLinkDeviceName'
    ]),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['mobile-link.js']),
    dataFiles: Object.freeze(['mobile-link.json', 'mobile-uploads', 'mobile-downloads-tmp'])
  }),
  Object.freeze({
    id: 'proxy',
    order: 70,
    defaultInstalled: false,
    category: 'optional-pack',
    displayName: Object.freeze({ 'zh-CN': '免 TUN 独立代理', 'zh-TW': '免 TUN 獨立代理', en: 'Standalone Proxy (No-TUN)' }),
    description: Object.freeze({
      'zh-CN': 'Antigravity 2.39+ 在 macOS/Windows 已自动读取系统代理；仅需单独指定代理、使用 Linux/旧版，或用连通性探测与 HTTP/1.1 防 EOF 断连时安装。',
      'zh-TW': 'Antigravity 2.39+ 在 macOS/Windows 已自動讀取系統代理；僅需單獨指定代理、使用 Linux/舊版，或用連通性探測與 HTTP/1.1 防 EOF 斷連時安裝。',
      en: 'Antigravity 2.39+ reads the macOS/Windows system proxy automatically. Install only for a per-app proxy, Linux/older versions, connectivity checks, or HTTP/1.1 anti-EOF fallback.'
    }),
    settingsKeys: Object.freeze(['proxyEnabled', 'proxyUrl', 'proxyBypass', 'proxyForceHttp1']),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze([])
  }),
  Object.freeze({
    id: 'ssh-remote',
    order: 80,
    defaultInstalled: true,
    category: 'core-pack',
    displayName: Object.freeze({ 'zh-CN': '顶栏服务器标签页', 'zh-TW': '頂欄伺服器分頁', en: 'Top-Bar SSH Server Tabs' }),
    description: Object.freeze({
      'zh-CN': '在顶栏展示本机与多台 SSH 服务器标签页，同坐标无感秒切原生窗口、关闭标签后台续跑，并支持粘贴 SSH 命令快速连接。',
      'zh-TW': '在頂欄展示本機與多台 SSH 伺服器分頁，同座標無感秒切原生視窗、關閉分頁背景續跑，並支援貼上 SSH 命令快速連線。',
      en: 'Top-bar tabs for local and native SSH windows with same-bounds switching, background continuation on close, and SSH paste.'
    }),
    settingsKeys: Object.freeze(['sshServerTabs', 'sshCommandPaste']),
    inlineModuleScripts: Object.freeze(['native-ssh-paste.mjs']),
    clientHelpers: Object.freeze([]),
    clientScripts: Object.freeze(['native-ssh-tabs.js']),
    dataFiles: Object.freeze(['ssh-tabs.json', 'ssh-projects', 'colab-hosts.json'])
  })
]);

export const MODULE_BY_ID = new Map(MODULE_CATALOG.map(entry => [entry.id, entry]));
export const ALL_MODULE_IDS = Object.freeze(MODULE_CATALOG.map(entry => entry.id));
export const DEFAULT_MODULE_IDS = Object.freeze(MODULE_CATALOG.filter(entry => entry.defaultInstalled).map(entry => entry.id));
export const OPTIONAL_MODULE_IDS = Object.freeze(MODULE_CATALOG.filter(entry => !entry.defaultInstalled).map(entry => entry.id));

export function isKnownModuleId(id) {
  return typeof id === 'string' && MODULE_BY_ID.has(id);
}

// coreRange in module.json uses the minimal form `>=X.Y.Z` (or an exact `X.Y.Z`), compared against the core version.
export function coreRangeSatisfied(range, coreVersion) {
  if (range === undefined || range === null || range === '') return true;
  const parse = v => {
    const m = String(v || '').trim().match(/^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/);
    return m ? m.slice(1, 4).map(Number) : null;
  };
  const m = String(range).trim().match(/^(>=)?\s*(\S+)$/);
  const want = m ? parse(m[2]) : null;
  const have = parse(coreVersion);
  if (!want || !have) return false;
  const cmp = have[0] - want[0] || have[1] - want[1] || have[2] - want[2];
  return m[1] ? cmp >= 0 : cmp === 0;
}

const sameSetting = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// `defaults` are the core DEFAULT_SETTINGS; v1.4.x stored settings as full objects, so any optics key that
// differs from its default means optics was in use.
export function detectLegacyUsedOptionalModules(rawSettings = {}, { hasSavedAccounts = false, hasSavedSsh = false, defaults = null } = {}) {
  const detected = new Set();
  const s = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
  const usedOptics = (
    (s.themePalette && s.themePalette !== 'native') ||
    (s.motionLevel && s.motionLevel !== 'off') ||
    s.userBubbleTint === true ||
    (s.mascotMode && s.mascotMode !== 'off') ||
    s.composerRestyle === true ||
    s.sidebarCompact === true ||
    s.sidebarNavFold === true ||
    s.streamInk === true ||
    s.convAura === true ||
    s.prismRim === true ||
    s.homeRipple === true ||
    s.smoothCaret === true ||
    s.contextStyle === 'vial' ||
    (s.accentTone && s.accentTone !== 'follow') ||
    (s.codeFont && s.codeFont !== 'default') ||
    s.codeLigatures === true ||
    Boolean(defaults && MODULE_BY_ID.get('optics').settingsKeys.some(key => key in s && key in defaults && !sameSetting(s[key], defaults[key])))
  );
  if (usedOptics) detected.add('optics');
  if (s.proxyEnabled === true || (typeof s.proxyUrl === 'string' && s.proxyUrl.trim() !== '')) detected.add('proxy');
  if (hasSavedSsh) detected.add('ssh-remote');
  return [...detected];
}
