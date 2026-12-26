/**
 * OpenMessenger - single-file app logic
 * Modes:
 *  - Local demo: BroadcastChannel + localStorage (real-time between tabs)
 *  - Firebase: Realtime Database + Storage (real-time across devices)
 */

(() => {
  'use strict';

  // -------------------- UTIL --------------------
  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const uid = () => 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
  const now = () => Date.now();
  const esc = (s = '') => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  const fmtTime = (ts) => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  const fmtDay = (ts) => {
    const d = new Date(ts);
    const today = new Date();
    const y = new Date();
    y.setDate(today.getDate() - 1);
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, today)) return 'Сегодня';
    if (same(d, y)) return 'Вчера';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  };
  const dayKey = (ts) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const safeText = (s) => (s == null ? '' : String(s));
  const isImageFile = (file) => file && file.type && file.type.startsWith('image/');
  const isVideoFile = (file) => file && file.type && file.type.startsWith('video/');
  const fileExt = (name = '') => {
    const m = String(name).match(/\.([a-z0-9]{1,6})$/i);
    return m ? m[1].toUpperCase() : 'FILE';
  };
  const bytesToSize = (bytes = 0) => {
    if (!bytes) return '0 Б';
    const k = 1024;
    const sizes = ['Б', 'КБ', 'МБ', 'ГБ'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return (bytes / Math.pow(k, i)).toFixed(i ? 1 : 0) + ' ' + sizes[i];
  };
  const debounce = (fn, ms = 300) => {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  };

  function toast(msg) {
    const wrap = $('toast-wrap');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function linkify(text) {
    // escape then linkify URLs
    let s = esc(text);
    s = s.replace(/(https?:\/\/[^\s<]+)/g, (url) => {
      const safe = url.replace(/"/g, '&quot;');
      return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a>`;
    });
    return s;
  }

  function downloadBlob(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('read error'));
      reader.readAsDataURL(file);
    });
  }

  function sanitizeRoomId(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_\-а-яё]/gi, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'general';
  }

  function makeColorFromString(str) {
    const colors = ['#6ab2e8', '#7bc67e', '#f2a65a', '#e07a7a', '#b48be0', '#5bc0c7', '#e6a5c2', '#8da4ef'];
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  }

  // -------------------- STORAGE --------------------
  const STORE_KEY = 'openmessenger_v1';
  const defaultState = () => ({
    profile: {
      id: 'u_' + Math.random().toString(36).slice(2, 10),
      name: '',
      avatar: '🦊',
      about: 'На связи',
      color: '#7ec1f0',
    },
    settings: {
      theme: 'light',
      firebaseConfig: null,
    },
    chats: [
      { id: 'general', name: 'Общий чат', type: 'group', avatar: '#', color: '#6ab2e8', createdAt: Date.now(), lastReadTs: 0, pinned: false, muted: false },
      { id: 'saved', name: 'Сохранённые', type: 'personal', avatar: '🔖', color: '#7bc67e', createdAt: Date.now(), lastReadTs: 0, pinned: true, muted: false, system: true },
    ],
    activeChatId: 'general',
    messagesByChat: {
      'general': [],
      'saved': []
    },
    ui: {
      lastRoomDraft: 'general'
    }
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const base = defaultState();
      // shallow merge with care
      const state = {
        ...base,
        ...parsed,
        profile: { ...base.profile, ...(parsed.profile || {}) },
        settings: { ...base.settings, ...(parsed.settings || {}) },
        ui: { ...base.ui, ...(parsed.ui || {}) },
        chats: Array.isArray(parsed.chats) && parsed.chats.length ? parsed.chats : base.chats,
        messagesByChat: parsed.messagesByChat && typeof parsed.messagesByChat === 'object' ? parsed.messagesByChat : base.messagesByChat,
        activeChatId: parsed.activeChatId || base.activeChatId,
      };
      // ensure saved exists
      if (!state.chats.find(c => c.id === 'saved')) {
        state.chats.unshift({ id: 'saved', name: 'Сохранённые', type: 'personal', avatar: '🔖', color: '#7bc67e', createdAt: Date.now(), lastReadTs: 0, pinned: true, muted: false, system: true });
        state.messagesByChat.saved = state.messagesByChat.saved || [];
      }
      // ensure message arrays
      state.chats.forEach(c => { if (!Array.isArray(state.messagesByChat[c.id])) state.messagesByChat[c.id] = []; });
      if (!state.chats.find(c => c.id === state.activeChatId)) state.activeChatId = state.chats[0].id;
      return state;
    } catch (e) {
      console.warn('State load failed, resetting', e);
      return defaultState();
    }
  }

  let state = loadState();
  function saveState() {
    try {
      const serialized = JSON.stringify(state);
      localStorage.setItem(STORE_KEY, serialized);
      // Also publish a lightweight sync signal so other tabs update even if BroadcastChannel is restricted
      if (!firebaseEnabled) {
        const roomId = state.activeChatId;
        const arr = state.messagesByChat[roomId] || [];
        const last = arr[arr.length - 1];
        if (last) {
          try {
            localStorage.setItem('openmessenger_sync_v1', JSON.stringify({ from: state.profile.id, at: Date.now(), chatId: roomId, msg: last }));
          } catch (_) {}
        }
      }
    } catch (e) {
      // localStorage can overflow with media dataURLs; handle gracefully
      console.warn('saveState failed', e);
      toast('Не удалось сохранить часть данных (хранилище заполнено).');
    }
  }

  // -------------------- APP STATE --------------------
  let firebaseApp = null;
  let firebaseDb = null;
  let firebaseStorage = null;
  let firebaseEnabled = false;
  let bc = null; // BroadcastChannel
  let currentRoomUnsub = null;
  let typingTimer = null;
  let typingRemoteTimer = null;
  let replyTo = null;
  let editingMessageId = null;
  let pendingAttachments = []; // {file, dataUrl, kind, name, size}
  let renderedMessageIds = new Set();
  let lastRenderedDayKey = null;
  let searchQuery = '';
  let msgSearchQuery = '';
  let contextMenuMessageId = null;
  let pinnedMessageIdByChat = {};
  let unreadByChat = {};
  let knownUsers = {}; // userId -> profile
  let onlineUsers = {}; // userId -> {name, avatar, ts}

  // -------------------- ELEMENTS --------------------
  const authScreen = $('auth-screen');
  const appEl = $('app');
  const loginName = $('login-name');
  const loginRoom = $('login-room');
  const loginBtn = $('login-btn');
  const avatarPicker = $('avatar-picker');
  const modePill = $('mode-pill');
  const modePillText = $('mode-pill-text');

  const chatListEl = $('chat-list');
  const messagesEl = $('messages');
  const messagesInner = $('messages-inner');
  const messageInput = $('message-input');
  const sendBtn = $('send-btn');
  const attachBtn = $('attach-btn');
  const fileInput = $('file-input');
  const emojiBtn = $('emoji-btn');
  const emojiPicker = $('emoji-picker');
  const emojiGrid = $('emoji-grid');
  const replyPreview = $('reply-preview');
  const replyPreviewName = $('reply-preview-name');
  const replyPreviewText = $('reply-preview-text');
  const replyCancel = $('reply-cancel');
  const attachPreview = $('attach-preview');
  const attachPreviewBody = $('attach-preview-body');
  const attachCancel = $('attach-cancel');
  const typingIndicator = $('typing-indicator');
  const typingText = $('typing-text');
  const connectionStatus = $('connection-status');
  const scrollBottomBtn = $('scroll-bottom');
  const scrollBadge = $('scroll-badge');

  // -------------------- THEME --------------------
  function applyTheme() {
    document.body.classList.toggle('dark', state.settings.theme === 'dark');
    const icon = $('theme-icon');
    if (icon) {
      icon.innerHTML = state.settings.theme === 'dark'
        ? '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>'
        : '<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>';
    }
  }
  function toggleTheme() {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
  }

  // -------------------- PROFILE / AUTH --------------------
  function getProfile() { return state.profile; }

  function setModeLabel() {
    if (firebaseEnabled) {
      modePill.classList.add('online');
      modePillText.textContent = 'Режим: Firebase (онлайн)';
      connectionStatus.textContent = '● Firebase подключён';
      connectionStatus.style.color = '#6bc067';
    } else {
      modePill.classList.remove('online');
      modePillText.textContent = 'Режим: локальный демо';
      connectionStatus.textContent = '● локальный режим (вкладки)';
      connectionStatus.style.color = '';
    }
    $('settings-mode-label').textContent = firebaseEnabled ? 'Firebase (онлайн между устройствами)' : 'локальный демо-режим';
  }

  function showApp() {
    authScreen.classList.add('hidden');
    appEl.classList.remove('hidden');
    syncProfileUI();
    renderChatList();
    openChat(state.activeChatId || state.chats[0].id, { force: true });
  }

  function showAuth() {
    appEl.classList.add('hidden');
    authScreen.classList.remove('hidden');
    loginName.value = state.profile.name || '';
    loginRoom.value = state.ui.lastRoomDraft || state.activeChatId || 'general';
    // select avatar
    qsa('.avatar-option', avatarPicker).forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.avatar === state.profile.avatar);
    });
  }

  function syncProfileUI() {
    const p = getProfile();
    $('me-name').textContent = p.name || 'Пользователь';
    $('me-status').textContent = p.about || 'в сети';
    $('me-avatar').innerHTML = `<span>${esc(p.avatar || '🙂')}</span>`;
    $('me-avatar').style.background = p.color || makeColorFromString(p.id);
    $('drawer-name').textContent = p.name || 'Пользователь';
    $('drawer-sub').textContent = `${p.about || 'На связи'} • ID: ${p.id.slice(0, 8)}`;
    $('drawer-avatar').innerHTML = `<span>${esc(p.avatar || '🙂')}</span>`;
    $('drawer-avatar').style.background = p.color || makeColorFromString(p.id);
    $('profile-avatar-preview').innerHTML = `<span>${esc(p.avatar || '🙂')}</span>`;
    $('profile-avatar-preview').style.background = p.color || makeColorFromString(p.id);
    $('profile-preview-name').textContent = p.name || 'Пользователь';
    $('profile-name').value = p.name || '';
    $('profile-about').value = p.about || '';
  }

  function completeLogin() {
    const name = loginName.value.trim();
    if (!name) {
      toast('Введите имя');
      loginName.focus();
      return;
    }
    const selected = qs('.avatar-option.selected', avatarPicker);
    const avatar = selected ? selected.dataset.avatar : '🦊';
    const roomId = sanitizeRoomId(loginRoom.value || 'general');
    state.profile.name = name;
    state.profile.avatar = avatar;
    state.profile.color = selected ? (selected.style.getPropertyValue('--av').trim() || makeColorFromString(name)) : makeColorFromString(name);
    state.ui.lastRoomDraft = roomId;
    // ensure room exists in chats
    ensureChat(roomId, { name: roomId === 'general' ? 'Общий чат' : `Комната: ${roomId}`, type: 'group', avatar: roomId === 'general' ? '#' : roomId.slice(0,2).toUpperCase() });
    state.activeChatId = roomId;
    saveState();
    showApp();
    toast('Добро пожаловать, ' + name + '!');
    // send join service message locally if new
    maybeSendJoinNotice(roomId);
  }

  function ensureChat(id, opts = {}) {
    const exists = state.chats.find(c => c.id === id);
    if (exists) return exists;
    const chat = {
      id,
      name: opts.name || id,
      type: opts.type || 'group',
      avatar: opts.avatar || (opts.type === 'personal' ? '👤' : id.slice(0,2).toUpperCase()),
      color: opts.color || makeColorFromString(id),
      createdAt: Date.now(),
      lastReadTs: Date.now(),
      pinned: false,
      muted: false,
    };
    state.chats.push(chat);
    if (!state.messagesByChat[id]) state.messagesByChat[id] = [];
    saveState();
    return chat;
  }

  // -------------------- CHAT LIST --------------------
  function getChatLastMessage(chatId) {
    const arr = state.messagesByChat[chatId] || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const m = arr[i];
      if (m && !m.deleted) return m;
    }
    return null;
  }

  function getUnreadCount(chatId) {
    const arr = state.messagesByChat[chatId] || [];
    const chat = state.chats.find(c => c.id === chatId);
    const lastRead = (chat && chat.lastReadTs) || 0;
    let n = 0;
    for (const m of arr) {
      if (!m) continue;
      if (m.senderId !== state.profile.id && m.ts > lastRead && !m.deleted) n++;
    }
    return n;
  }

  function renderChatList() {
    const filter = qs('.tab.active')?.dataset.filter || 'all';
    const q = (searchQuery || '').trim().toLowerCase();
    let chats = [...state.chats];
    // sort: pinned first, then last message time
    chats.sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      const la = getChatLastMessage(a.id)?.ts || a.createdAt || 0;
      const lb = getChatLastMessage(b.id)?.ts || b.createdAt || 0;
      return lb - la;
    });

    chatListEl.innerHTML = '';
    chats.forEach(chat => {
      if (filter === 'groups' && !(chat.type === 'group' || chat.type === 'channel')) return;
      if (filter === 'personal' && chat.type !== 'personal') return;
      if (q) {
        const last = getChatLastMessage(chat.id);
        const hay = `${chat.name} ${chat.id} ${(last && last.text) || ''}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      const last = getChatLastMessage(chat.id);
      const unread = getUnreadCount(chat.id);
      const item = document.createElement('button');
      item.className = 'chat-item' + (chat.id === state.activeChatId ? ' active' : '');
      item.dataset.chatId = chat.id;

      let preview = 'Нет сообщений';
      if (last) {
        if (last.deleted) preview = 'Сообщение удалено';
        else if (last.type === 'image') preview = '📷 Фото';
        else if (last.type === 'video') preview = '🎬 Видео';
        else if (last.type === 'file') preview = '📎 Файл';
        else preview = safeText(last.text || '');
      }
      const senderPrefix = last && !last.deleted ? (last.senderId === state.profile.id ? '<span class="sender">Вы: </span>' : (chat.type !== 'personal' ? `<span class="sender">${esc((last.senderName || '').split(' ')[0])}: </span>` : '')) : '';
      const timeStr = last ? fmtTime(last.ts) : '';

      item.innerHTML = `
        <div class="avatar" style="background:${esc(chat.color || makeColorFromString(chat.id))}"><span>${esc(chat.avatar || chat.name.slice(0,1))}</span></div>
        <div class="chat-item-body">
          <div class="chat-item-top">
            <div class="chat-item-name">${esc(chat.name)}</div>
            <div class="chat-item-time">${esc(timeStr)}</div>
          </div>
          <div class="chat-item-bottom">
            <div class="chat-item-msg">${senderPrefix}${esc(preview)}</div>
            ${unread > 0 ? `<div class="chat-item-badge ${chat.muted ? 'muted-badge' : ''}">${unread}</div>` : ''}
          </div>
        </div>
      `;
      item.addEventListener('click', () => openChat(chat.id));
      chatListEl.appendChild(item);
    });

    if (!chatListEl.children.length) {
      const empty = document.createElement('div');
      empty.style.padding = '24px 16px';
      empty.style.color = 'var(--text-muted)';
      empty.style.fontSize = '14px';
      empty.textContent = 'Ничего не найдено';
      chatListEl.appendChild(empty);
    }
  }

  // -------------------- MESSAGES RENDER --------------------
  function getActiveChat() {
    return state.chats.find(c => c.id === state.activeChatId) || state.chats[0];
  }

  function scrollToBottom(force = false) {
    const nearBottom = (messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight) < 120;
    if (force || nearBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function updateScrollButton() {
    const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
    const show = distance > 160;
    scrollBottomBtn.classList.toggle('hidden', !show);
  }

  function buildMessageNode(msg, chat) {
    if (msg.type === 'service') {
      const row = document.createElement('div');
      row.className = 'message-row service-row';
      row.dataset.id = msg.id;
      row.innerHTML = `<div class="service-bubble">${esc(msg.text || '')}</div>`;
      return row;
    }

    const isOut = msg.senderId === state.profile.id;
    const row = document.createElement('div');
    row.className = `message-row ${isOut ? 'out' : 'in'}`;
    row.dataset.id = msg.id;

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.dataset.id = msg.id;

    // Forwarded label
    if (msg.forwardedFrom) {
      const f = document.createElement('div');
      f.className = 'bubble-forwarded';
      f.textContent = `Переслано от ${msg.forwardedFrom}`;
      bubble.appendChild(f);
    }

    // Sender name for incoming in groups
    if (!isOut && chat && (chat.type === 'group' || chat.type === 'channel')) {
      const sn = document.createElement('div');
      sn.className = 'bubble-sender';
      sn.textContent = msg.senderName || 'Участник';
      sn.style.color = makeColorFromString(msg.senderId || msg.senderName || 'u');
      bubble.appendChild(sn);
    }

    // Reply quote
    if (msg.replyTo && msg.replyTo.id) {
      const rq = document.createElement('div');
      rq.className = 'bubble-reply';
      rq.dataset.replyTo = msg.replyTo.id;
      rq.innerHTML = `<div class="bubble-reply-name">${esc(msg.replyTo.senderName || 'Сообщение')}</div><div class="bubble-reply-text">${esc(msg.replyTo.text || (msg.replyTo.type === 'image' ? 'Фото' : msg.replyTo.type === 'video' ? 'Видео' : 'Вложение'))}</div>`;
      rq.addEventListener('click', (e) => {
        e.stopPropagation();
        jumpToMessage(msg.replyTo.id);
      });
      bubble.appendChild(rq);
    }

    // Media
    if (msg.type === 'image' && msg.mediaUrl) {
      const media = document.createElement('div');
      media.className = 'bubble-media';
      const img = document.createElement('img');
      img.src = msg.mediaUrl;
      img.alt = msg.fileName || 'Фото';
      img.loading = 'lazy';
      img.addEventListener('click', () => openMediaViewer(msg));
      media.appendChild(img);
      bubble.appendChild(media);
    } else if (msg.type === 'video' && msg.mediaUrl) {
      const media = document.createElement('div');
      media.className = 'bubble-media';
      const video = document.createElement('video');
      video.src = msg.mediaUrl;
      video.controls = true;
      video.preload = 'metadata';
      video.playsInline = true;
      media.appendChild(video);
      bubble.appendChild(media);
    } else if (msg.type === 'file' && msg.mediaUrl) {
      const media = document.createElement('div');
      media.className = 'bubble-media';
      const a = document.createElement('a');
      a.href = msg.mediaUrl;
      a.download = msg.fileName || 'file';
      a.target = '_blank';
      a.rel = 'noopener';
      a.style.textDecoration = 'none';
      a.style.color = 'inherit';
      a.innerHTML = `
        <div class="file-card">
          <div class="file-card-icon">${esc(fileExt(msg.fileName))}</div>
          <div class="file-card-info">
            <div class="file-card-name">${esc(msg.fileName || 'Файл')}</div>
            <div class="file-card-size">${esc(bytesToSize(msg.fileSize || 0))}</div>
          </div>
        </div>`;
      media.appendChild(a);
      bubble.appendChild(media);
    }

    // Text
    if (msg.text) {
      const text = document.createElement('div');
      text.className = 'bubble-text';
      text.innerHTML = linkify(msg.text);
      bubble.appendChild(text);
    } else if (msg.deleted) {
      const text = document.createElement('div');
      text.className = 'bubble-text';
      text.style.fontStyle = 'italic';
      text.style.color = 'var(--text-muted)';
      text.textContent = 'Сообщение удалено';
      bubble.appendChild(text);
    }

    // Meta
    const meta = document.createElement('div');
    meta.className = 'bubble-meta';
    const edited = msg.editedAt ? '<span class="bubble-edited">изменено</span>' : '';
    const checks = isOut ? '<span class="bubble-checks">✓✓</span>' : '';
    meta.innerHTML = `${edited}<span>${fmtTime(msg.ts)}</span>${checks}`;
    bubble.appendChild(meta);

    // Context menu handlers
    bubble.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, msg.id);
    });
    // long press for mobile
    let pressTimer = null;
    bubble.addEventListener('touchstart', (e) => {
      pressTimer = setTimeout(() => {
        const t = e.touches[0];
        openContextMenu(t.clientX, t.clientY, msg.id);
      }, 450);
    }, { passive: true });
    bubble.addEventListener('touchend', () => clearTimeout(pressTimer));
    bubble.addEventListener('touchmove', () => clearTimeout(pressTimer));

    row.appendChild(bubble);
    return row;
  }

  function renderMessages(chatId, { preserveScroll = false } = {}) {
    const chat = state.chats.find(c => c.id === chatId);
    const arr = state.messagesByChat[chatId] || [];
    const prevScrollBottom = messagesEl.scrollHeight - messagesEl.scrollTop;
    messagesInner.innerHTML = '';
    renderedMessageIds.clear();
    lastRenderedDayKey = null;

    const filtered = msgSearchQuery
      ? arr.filter(m => (m.text || '').toLowerCase().includes(msgSearchQuery.toLowerCase()) || (m.senderName || '').toLowerCase().includes(msgSearchQuery.toLowerCase()))
      : arr;

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.style.margin = 'auto';
      empty.style.padding = '30px 16px';
      empty.style.textAlign = 'center';
      empty.style.color = 'var(--text-muted)';
      empty.innerHTML = msgSearchQuery
        ? '<div style="font-size:15px;font-weight:600;margin-bottom:6px;">Ничего не найдено</div><div style="font-size:13px;">Попробуйте другой запрос</div>'
        : '<div style="font-size:15px;font-weight:600;margin-bottom:6px;color:var(--text);">Пока нет сообщений</div><div style="font-size:13px;">Напишите первое сообщение, отправьте фото или видео.</div>';
      messagesInner.appendChild(empty);
    } else {
      filtered.forEach(msg => {
        const dk = dayKey(msg.ts || Date.now());
        if (dk !== lastRenderedDayKey) {
          lastRenderedDayKey = dk;
          const sep = document.createElement('div');
          sep.className = 'day-separator';
          sep.textContent = fmtDay(msg.ts || Date.now());
          messagesInner.appendChild(sep);
        }
        messagesInner.appendChild(buildMessageNode(msg, chat));
        renderedMessageIds.add(msg.id);
      });
    }

    updatePinnedBar(chatId);

    if (preserveScroll) {
      messagesEl.scrollTop = Math.max(0, messagesEl.scrollHeight - prevScrollBottom);
    } else {
      scrollToBottom(true);
    }
    updateScrollButton();
    updateMsgSearchCount(filtered.length, arr.length);
  }

  function appendMessageNodeIfNeeded(msg, chatId) {
    if (chatId !== state.activeChatId) return;
    if (renderedMessageIds.has(msg.id)) return;
    if (msgSearchQuery && !(msg.text || '').toLowerCase().includes(msgSearchQuery.toLowerCase())) return;
    const chat = state.chats.find(c => c.id === chatId);
    const dk = dayKey(msg.ts || Date.now());
    if (dk !== lastRenderedDayKey) {
      lastRenderedDayKey = dk;
      const sep = document.createElement('div');
      sep.className = 'day-separator';
      sep.textContent = fmtDay(msg.ts || Date.now());
      messagesInner.appendChild(sep);
    }
    // remove empty placeholder
    const empty = messagesInner.querySelector('[style*="margin: auto"]');
    if (empty) empty.remove();
    messagesInner.appendChild(buildMessageNode(msg, chat));
    renderedMessageIds.add(msg.id);
    scrollToBottom(false);
    updateScrollButton();
  }

  function updatePinnedBar(chatId) {
    const pinnedId = pinnedMessageIdByChat[chatId];
    const bar = $('pinned-bar');
    if (!pinnedId) {
      bar.classList.add('hidden');
      return;
    }
    const msg = (state.messagesByChat[chatId] || []).find(m => m.id === pinnedId);
    if (!msg) {
      bar.classList.add('hidden');
      return;
    }
    $('pinned-text').textContent = msg.text || (msg.type === 'image' ? 'Фото' : msg.type === 'video' ? 'Видео' : 'Вложение');
    bar.classList.remove('hidden');
    bar.onclick = () => jumpToMessage(pinnedId);
  }

  function jumpToMessage(msgId) {
    const el = messagesInner.querySelector(`[data-id="${CSS.escape(msgId)}"] .bubble`);
    if (!el) {
      toast('Сообщение не найдено в текущем списке');
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('highlight');
    setTimeout(() => el.classList.remove('highlight'), 1400);
  }
  // -------------------- OPEN CHAT --------------------
  function openChat(chatId, opts = {}) {
    const chat = state.chats.find(c => c.id === chatId);
    if (!chat) return;
    const changed = state.activeChatId !== chatId;
    state.activeChatId = chatId;
    chat.lastReadTs = Date.now();
    saveState();

    // header
    $('peer-name').textContent = chat.name;
    $('peer-avatar').innerHTML = `<span>${esc(chat.avatar || chat.name.slice(0,1))}</span>`;
    $('peer-avatar').style.background = chat.color || makeColorFromString(chat.id);
    $('peer-badge').textContent = chat.type === 'channel' ? 'канал' : (chat.type === 'personal' ? 'личный' : 'группа');
    updatePeerStatus();

    // mark read
    unreadByChat[chatId] = 0;
    renderChatList();
    renderMessages(chatId);

    // mobile
    appEl.classList.add('chat-open');
    closeContextMenu();
    cancelReply();
    cancelEdit();
    clearAttachments();

    if (changed || opts.force) {
      subscribeToChat(chatId);
    }
  }

  function updatePeerStatus() {
    const chat = getActiveChat();
    if (!chat) return;
    if (firebaseEnabled) {
      const count = Object.keys(onlineUsers).length;
      $('peer-status').textContent = count > 0 ? `${count} в сети` : 'онлайн';
    } else {
      // local mode: show members count approximation
      const msgs = state.messagesByChat[chat.id] || [];
      const senders = new Set(msgs.map(m => m.senderId).filter(Boolean));
      senders.add(state.profile.id);
      const n = senders.size;
      $('peer-status').textContent = n === 1 ? 'только вы (откройте вторую вкладку для теста)' : `${n} участника`;
    }
  }

  // -------------------- SEND / RECEIVE --------------------
  function buildBaseMessage(payload = {}) {
    const p = getProfile();
    return {
      id: uid(),
      ts: now(),
      senderId: p.id,
      senderName: p.name,
      senderAvatar: p.avatar,
      chatId: state.activeChatId,
      type: payload.type || 'text',
      text: safeText(payload.text || '').trim(),
      mediaUrl: payload.mediaUrl || '',
      fileName: payload.fileName || '',
      fileSize: payload.fileSize || 0,
      replyTo: payload.replyTo || null,
      forwardedFrom: payload.forwardedFrom || '',
      editedAt: null,
      deleted: false,
    };
  }

  function addMessageLocal(chatId, msg, { broadcast = true, persist = true } = {}) {
    if (!state.messagesByChat[chatId]) state.messagesByChat[chatId] = [];
    const arr = state.messagesByChat[chatId];
    // dedupe
    if (arr.some(m => m.id === msg.id)) return false;
    arr.push(msg);
    // limit local storage size (keep last 300 per chat)
    if (arr.length > 400) {
      state.messagesByChat[chatId] = arr.slice(-350);
    }
    if (persist) saveState();
    if (broadcast) broadcastLocal({ kind: 'message', chatId, msg });
    return true;
  }

  function upsertMessageLocal(chatId, msg, { broadcast = true, persist = true } = {}) {
    if (!state.messagesByChat[chatId]) state.messagesByChat[chatId] = [];
    const arr = state.messagesByChat[chatId];
    const idx = arr.findIndex(m => m.id === msg.id);
    if (idx === -1) arr.push(msg);
    else arr[idx] = { ...arr[idx], ...msg };
    if (persist) saveState();
    if (broadcast) broadcastLocal({ kind: 'upsert', chatId, msg: arr[idx === -1 ? arr.length - 1 : idx] });
  }

  function deleteMessageLocal(chatId, msgId, { broadcast = true, persist = true } = {}) {
    const arr = state.messagesByChat[chatId] || [];
    const m = arr.find(x => x.id === msgId);
    if (!m) return;
    m.deleted = true;
    m.text = '';
    m.mediaUrl = '';
    m.fileName = '';
    m.type = 'text';
    m.editedAt = Date.now();
    if (persist) saveState();
    if (broadcast) broadcastLocal({ kind: 'delete', chatId, msgId });
  }

  async function handleSend() {
    const chat = getActiveChat();
    if (!chat) return;
    const text = messageInput.value.trim();
    const hasAttachments = pendingAttachments.length > 0;

    if (!text && !hasAttachments) {
      // voice stub / mic feel: show hint
      toast('Введите сообщение или прикрепите фото/видео');
      return;
    }

    // Edit mode
    if (editingMessageId) {
      await commitEdit(text);
      return;
    }

    // Send attachments as messages
    if (hasAttachments) {
      sendBtn.disabled = true;
      try {
        for (const att of pendingAttachments) {
          await sendAttachment(chat.id, att, text && pendingAttachments.length === 1 ? text : '');
        }
        // if multiple attachments and there is text, send text separately
        if (text && pendingAttachments.length > 1) {
          await sendTextMessage(chat.id, text);
        }
      } catch (e) {
        console.error(e);
        toast('Ошибка при отправке вложения');
      } finally {
        sendBtn.disabled = false;
      }
      clearAttachments();
      messageInput.value = '';
      autoResizeInput();
      cancelReply();
      return;
    }

    // Text only
    await sendTextMessage(chat.id, text);
    messageInput.value = '';
    autoResizeInput();
    cancelReply();
  }

  async function sendTextMessage(chatId, text) {
    const msg = buildBaseMessage({
      type: 'text',
      text,
      replyTo: replyTo ? { id: replyTo.id, senderName: replyTo.senderName, text: (replyTo.text || '').slice(0, 120), type: replyTo.type } : null
    });
    await dispatchMessage(chatId, msg);
  }

  async function sendAttachment(chatId, att, caption = '') {
    let mediaUrl = att.dataUrl;
    let type = att.kind;

    // Firebase upload if enabled
    if (firebaseEnabled && firebaseStorage && att.file) {
      try {
        mediaUrl = await uploadToFirebase(att.file, chatId);
      } catch (e) {
        console.warn('Firebase upload failed, falling back to dataURL', e);
        toast('Не удалось загрузить в Firebase Storage. Используется локальное вложение.');
        // keep dataUrl fallback
        mediaUrl = att.dataUrl;
      }
    }

    const msg = buildBaseMessage({
      type,
      text: caption || '',
      mediaUrl,
      fileName: att.name || att.file?.name || '',
      fileSize: att.size || att.file?.size || 0,
      replyTo: replyTo ? { id: replyTo.id, senderName: replyTo.senderName, text: (replyTo.text || '').slice(0, 120), type: replyTo.type } : null
    });
    await dispatchMessage(chatId, msg);
  }

  async function dispatchMessage(chatId, msg) {
    // Local add immediately
    const added = addMessageLocal(chatId, msg, { broadcast: !firebaseEnabled, persist: true });
    if (added && chatId === state.activeChatId) {
      appendMessageNodeIfNeeded(msg, chatId);
    }
    renderChatList();
    updatePeerStatus();

    // Firebase send
    if (firebaseEnabled && firebaseDb) {
      try {
        await firebaseDb.ref(`rooms/${chatId}/messages/${msg.id}`).set(msg);
      } catch (e) {
        console.error('Firebase send failed', e);
        toast('Ошибка отправки в Firebase. Проверьте настройки.');
      }
    }
  }

  function maybeSendJoinNotice(chatId) {
    const arr = state.messagesByChat[chatId] || [];
    const already = arr.some(m => m.type === 'service' && m.senderId === state.profile.id && (m.text || '').includes('присоединился'));
    if (already) return;
    const msg = {
      id: uid(),
      ts: now(),
      senderId: state.profile.id,
      senderName: state.profile.name,
      chatId,
      type: 'service',
      text: `${state.profile.name} присоединился(ась) к чату`,
    };
    addMessageLocal(chatId, msg, { broadcast: !firebaseEnabled, persist: true });
    if (firebaseEnabled && firebaseDb) {
      firebaseDb.ref(`rooms/${chatId}/messages/${msg.id}`).set(msg).catch(() => {});
    }
  }
  // -------------------- FIREBASE --------------------
  function getSavedFirebaseConfig() {
    return state.settings.firebaseConfig || null;
  }

  function initFirebaseFromState() {
    const cfg = getSavedFirebaseConfig();
    if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
      firebaseEnabled = false;
      firebaseApp = null;
      firebaseDb = null;
      firebaseStorage = null;
      setModeLabel();
      return false;
    }
    try {
      if (!window.firebase) {
        console.warn('Firebase SDK not loaded');
        firebaseEnabled = false;
        setModeLabel();
        return false;
      }
      // avoid duplicate app
      if (firebaseApp) {
        try { firebaseApp.delete(); } catch (_) {}
        firebaseApp = null;
      }
      firebaseApp = firebase.initializeApp(cfg, 'openmessenger_' + Date.now());
      firebaseDb = firebase.database();
      firebaseStorage = firebase.storage ? firebase.storage() : null;
      firebaseEnabled = true;
      setModeLabel();
      setupPresence();
      return true;
    } catch (e) {
      console.error('Firebase init error', e);
      firebaseEnabled = false;
      firebaseDb = null;
      firebaseStorage = null;
      setModeLabel();
      toast('Ошибка Firebase-конфига. Проверьте JSON.');
      return false;
    }
  }

  function subscribeToChat(chatId) {
    // detach previous
    if (currentRoomUnsub) {
      try { currentRoomUnsub(); } catch (_) {}
      currentRoomUnsub = null;
    }

    if (firebaseEnabled && firebaseDb) {
      const ref = firebaseDb.ref(`rooms/${chatId}/messages`);
      const handler = ref.limitToLast(300);
      const onChildAdded = (snap) => {
        const msg = snap.val();
        if (!msg || !msg.id) return;
        const added = addMessageLocal(chatId, normalizeMsg(msg), { broadcast: false, persist: true });
        if (added) {
          if (chatId === state.activeChatId) appendMessageNodeIfNeeded(msg, chatId);
          renderChatList();
          updatePeerStatus();
        }
      };
      const onChildChanged = (snap) => {
        const msg = snap.val();
        if (!msg || !msg.id) return;
        upsertMessageLocal(chatId, normalizeMsg(msg), { broadcast: false, persist: true });
        if (chatId === state.activeChatId) renderMessages(chatId, { preserveScroll: true });
        renderChatList();
      };
      handler.on('child_added', onChildAdded);
      handler.on('child_changed', onChildChanged);

      // typing
      const typingRef = firebaseDb.ref(`rooms/${chatId}/typing`);
      const onTyping = (snap) => {
        const val = snap.val() || {};
        handleRemoteTyping(val);
      };
      typingRef.on('value', onTyping);

      // presence
      const presenceRef = firebaseDb.ref(`rooms/${chatId}/presence`);
      const onPresence = (snap) => {
        onlineUsers = snap.val() || {};
        // remove stale
        const cutoff = Date.now() - 30000;
        Object.keys(onlineUsers).forEach(k => { if (!onlineUsers[k] || onlineUsers[k].ts < cutoff) delete onlineUsers[k]; });
        updatePeerStatus();
      };
      presenceRef.on('value', onPresence);

      currentRoomUnsub = () => {
        try { handler.off('child_added', onChildAdded); } catch (_) {}
        try { handler.off('child_changed', onChildChanged); } catch (_) {}
        try { typingRef.off('value', onTyping); } catch (_) {}
        try { presenceRef.off('value', onPresence); } catch (_) {}
      };

      // mark self online
      touchPresence(chatId);
    } else {
      // local mode: nothing to subscribe, BroadcastChannel is global
      updatePeerStatus();
    }
  }

  function normalizeMsg(msg) {
    return {
      id: msg.id || uid(),
      ts: msg.ts || Date.now(),
      senderId: msg.senderId || '',
      senderName: msg.senderName || 'Пользователь',
      senderAvatar: msg.senderAvatar || '🙂',
      chatId: msg.chatId || state.activeChatId,
      type: msg.type || 'text',
      text: safeText(msg.text || ''),
      mediaUrl: msg.mediaUrl || '',
      fileName: msg.fileName || '',
      fileSize: msg.fileSize || 0,
      replyTo: msg.replyTo || null,
      forwardedFrom: msg.forwardedFrom || '',
      editedAt: msg.editedAt || null,
      deleted: !!msg.deleted,
    };
  }

  async function uploadToFirebase(file, chatId) {
    if (!firebaseStorage) throw new Error('Storage not available');
    const safeName = (file.name || 'file').replace(/[^\w.\-а-яё]/gi, '_');
    const path = `openmessenger/${chatId}/${Date.now()}_${Math.random().toString(36).slice(2,8)}_${safeName}`;
    const ref = firebaseStorage.ref().child(path);
    const snap = await ref.put(file);
    const url = await snap.ref.getDownloadURL();
    return url;
  }

  function setupPresence() {
    if (!firebaseEnabled || !firebaseDb) return;
    // periodic presence update
    window.addEventListener('beforeunload', () => {
      try { setTyping(false); } catch (_) {}
    });
  }

  function touchPresence(chatId) {
    if (!firebaseEnabled || !firebaseDb || !chatId) return;
    const p = getProfile();
    const payload = { name: p.name, avatar: p.avatar, ts: Date.now() };
    firebaseDb.ref(`rooms/${chatId}/presence/${p.id}`).set(payload).catch(() => {});
  }

  function setTyping(isTyping) {
    const chatId = state.activeChatId;
    if (!chatId) return;
    if (firebaseEnabled && firebaseDb) {
      const ref = firebaseDb.ref(`rooms/${chatId}/typing/${state.profile.id}`);
      if (isTyping) {
        ref.set({ name: state.profile.name, ts: Date.now() }).catch(() => {});
      } else {
        ref.remove().catch(() => {});
      }
    } else {
      broadcastLocal({ kind: 'typing', chatId, user: { id: state.profile.id, name: state.profile.name }, isTyping });
    }
  }

  function handleRemoteTyping(mapOrPayload) {
    // Firebase gives map of userId -> {name,ts}
    const myId = state.profile.id;
    let names = [];
    if (mapOrPayload && mapOrPayload.kind === 'typing') {
      // local broadcast
      if (mapOrPayload.user?.id === myId) return;
      if (mapOrPayload.chatId !== state.activeChatId) return;
      if (mapOrPayload.isTyping) {
        showTyping(mapOrPayload.user.name || 'Кто-то');
      } else {
        hideTyping();
      }
      return;
    }
    const nowTs = Date.now();
    Object.entries(mapOrPayload || {}).forEach(([id, v]) => {
      if (id === myId) return;
      if (v && (nowTs - (v.ts || 0) < 6000)) names.push(v.name || 'Кто-то');
    });
    if (names.length) showTyping(names.join(', '));
    else hideTyping();
  }

  function showTyping(name) {
    typingText.textContent = `${name} печатает...`;
    typingIndicator.classList.remove('hidden');
    clearTimeout(typingRemoteTimer);
    typingRemoteTimer = setTimeout(hideTyping, 3500);
  }
  function hideTyping() {
    typingIndicator.classList.add('hidden');
  }
  // -------------------- BROADCAST CHANNEL (LOCAL MODE) --------------------
  function initBroadcast() {
    try {
      if ('BroadcastChannel' in window) {
        bc = new BroadcastChannel('openmessenger_channel');
        bc.onmessage = (ev) => handleLocalBroadcast(ev.data);
      }
    } catch (e) {
      console.warn('BroadcastChannel unavailable', e);
      bc = null;
    }
    // Fallback / extra sync across tabs via storage event
    window.addEventListener('storage', (e) => {
      if (firebaseEnabled) return;
      if (e.key === 'openmessenger_sync_v1' && e.newValue) {
        try {
          const payload = JSON.parse(e.newValue);
          if (payload && payload.msg && payload.from !== state.profile.id) {
            ensureChat(payload.chatId, { name: payload.chatId === 'general' ? 'Общий чат' : `Комната: ${payload.chatId}`, type: 'group', avatar: payload.chatId.slice(0,2).toUpperCase() });
            const added = addMessageLocal(payload.chatId, normalizeMsg(payload.msg), { broadcast: false, persist: true });
            if (added) {
              if (payload.chatId === state.activeChatId) appendMessageNodeIfNeeded(payload.msg, payload.chatId);
              renderChatList();
              updatePeerStatus();
            }
          }
        } catch (_) {}
      }
    });
  }

  function broadcastLocal(payload) {
    if (!bc) return;
    try {
      bc.postMessage({ ...payload, from: state.profile.id, at: Date.now() });
    } catch (e) {
      console.warn('broadcast failed', e);
    }
  }

  function handleLocalBroadcast(data) {
    if (!data || data.from === state.profile.id) return;
    switch (data.kind) {
      case 'message': {
        const { chatId, msg } = data;
        if (!chatId || !msg) return;
        ensureChat(chatId, { name: chatId === 'general' ? 'Общий чат' : `Комната: ${chatId}`, type: 'group', avatar: chatId.slice(0,2).toUpperCase() });
        const added = addMessageLocal(chatId, normalizeMsg(msg), { broadcast: false, persist: true });
        if (added) {
          if (chatId === state.activeChatId) appendMessageNodeIfNeeded(msg, chatId);
          else {
            // unread badge will be calculated from lastReadTs
          }
          renderChatList();
          updatePeerStatus();
          if (chatId !== state.activeChatId) showToastMaybe(`${msg.senderName || 'Новое сообщение'}: ${msg.text ? msg.text.slice(0, 40) : 'Вложение'}`);
        }
        break;
      }
      case 'upsert': {
        const { chatId, msg } = data;
        if (!chatId || !msg) return;
        upsertMessageLocal(chatId, normalizeMsg(msg), { broadcast: false, persist: true });
        if (chatId === state.activeChatId) renderMessages(chatId, { preserveScroll: true });
        renderChatList();
        break;
      }
      case 'delete': {
        const { chatId, msgId } = data;
        if (!chatId || !msgId) return;
        deleteMessageLocal(chatId, msgId, { broadcast: false, persist: true });
        if (chatId === state.activeChatId) renderMessages(chatId, { preserveScroll: true });
        renderChatList();
        break;
      }
      case 'typing': {
        handleRemoteTyping(data);
        break;
      }
      case 'ping': {
        // could be used for presence; not required
        break;
      }
      default:
        break;
    }
  }

  function showToastMaybe(text) {
    // small toast for background messages
    toast(text);
  }

  // -------------------- ATTACHMENTS --------------------
  function openFilePicker() {
    fileInput.click();
  }

  async function handleFilesSelected(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    for (const file of list) {
      // limit size for local mode / dataURL
      const maxMb = firebaseEnabled ? 25 : 6;
      if (file.size > maxMb * 1024 * 1024) {
        toast(`Файл "${file.name}" слишком большой (лимит ${maxMb} МБ).`);
        continue;
      }
      let kind = 'file';
      if (isImageFile(file)) kind = 'image';
      else if (isVideoFile(file)) kind = 'video';

      try {
        const dataUrl = await readFileAsDataURL(file);
        pendingAttachments.push({ file, dataUrl, kind, name: file.name, size: file.size });
      } catch (e) {
        console.error(e);
        toast('Не удалось прочитать файл: ' + file.name);
      }
    }
    renderAttachmentPreview();
    fileInput.value = '';
  }

  function renderAttachmentPreview() {
    if (!pendingAttachments.length) {
      attachPreview.classList.add('hidden');
      attachPreviewBody.innerHTML = '';
      return;
    }
    attachPreview.classList.remove('hidden');
    attachPreviewBody.innerHTML = '';
    pendingAttachments.forEach((att, i) => {
      if (att.kind === 'image') {
        const img = document.createElement('img');
        img.className = 'attach-thumb';
        img.src = att.dataUrl;
        img.alt = att.name;
        img.title = att.name;
        attachPreviewBody.appendChild(img);
      } else if (att.kind === 'video') {
        const chip = document.createElement('div');
        chip.className = 'attach-file-chip';
        chip.textContent = '🎬 ' + att.name;
        attachPreviewBody.appendChild(chip);
      } else {
        const chip = document.createElement('div');
        chip.className = 'attach-file-chip';
        chip.textContent = '📎 ' + att.name;
        attachPreviewBody.appendChild(chip);
      }
    });
  }

  function clearAttachments() {
    pendingAttachments = [];
    renderAttachmentPreview();
  }

  // -------------------- REPLY / EDIT / CONTEXT MENU --------------------
  function startReply(msgId) {
    const msg = (state.messagesByChat[state.activeChatId] || []).find(m => m.id === msgId);
    if (!msg) return;
    replyTo = msg;
    editingMessageId = null;
    replyPreviewName.textContent = msg.senderName || 'Сообщение';
    replyPreviewText.textContent = msg.text || (msg.type === 'image' ? 'Фото' : msg.type === 'video' ? 'Видео' : 'Вложение');
    replyPreview.classList.remove('hidden');
    messageInput.focus();
  }
  function cancelReply() {
    replyTo = null;
    replyPreview.classList.add('hidden');
  }

  function startEdit(msgId) {
    const msg = (state.messagesByChat[state.activeChatId] || []).find(m => m.id === msgId);
    if (!msg || msg.senderId !== state.profile.id || msg.deleted) return;
    editingMessageId = msgId;
    replyTo = null;
    replyPreview.classList.add('hidden');
    messageInput.value = msg.text || '';
    autoResizeInput();
    messageInput.focus();
    toast('Режим редактирования');
    $('send-icon').outerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" id="send-icon"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
  }
  function cancelEdit() {
    if (!editingMessageId) return;
    editingMessageId = null;
    messageInput.value = '';
    autoResizeInput();
    $('send-icon').outerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" id="send-icon"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>';
  }

  async function commitEdit(newText) {
    const chatId = state.activeChatId;
    const arr = state.messagesByChat[chatId] || [];
    const msg = arr.find(m => m.id === editingMessageId);
    if (!msg) { cancelEdit(); return; }
    const trimmed = (newText || '').trim();
    if (!trimmed) {
      toast('Сообщение не может быть пустым');
      return;
    }
    msg.text = trimmed;
    msg.editedAt = Date.now();
    upsertMessageLocal(chatId, msg, { broadcast: !firebaseEnabled, persist: true });
    if (firebaseEnabled && firebaseDb) {
      try { await firebaseDb.ref(`rooms/${chatId}/messages/${msg.id}`).update({ text: msg.text, editedAt: msg.editedAt }); } catch (e) { console.warn(e); }
    }
    cancelEdit();
    renderMessages(chatId, { preserveScroll: true });
    renderChatList();
  }

  function openContextMenu(x, y, msgId) {
    contextMenuMessageId = msgId;
    const menu = $('context-menu');
    const msg = (state.messagesByChat[state.activeChatId] || []).find(m => m.id === msgId);
    const mine = msg && msg.senderId === state.profile.id;
    $('ctx-edit').style.display = mine ? '' : 'none';
    $('ctx-delete').style.display = mine ? '' : 'none';

    menu.classList.remove('hidden');
    // position
    const pad = 8;
    const mw = 200;
    const mh = 260;
    const left = clamp(x, pad, window.innerWidth - mw - pad);
    const top = clamp(y, pad, window.innerHeight - mh - pad);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function closeContextMenu() {
    $('context-menu').classList.add('hidden');
    contextMenuMessageId = null;
  }

  async function handleContextAction(action) {
    const chatId = state.activeChatId;
    const msgId = contextMenuMessageId;
    const msg = (state.messagesByChat[chatId] || []).find(m => m.id === msgId);
    closeContextMenu();
    if (!msg) return;

    switch (action) {
      case 'reply':
        startReply(msgId);
        break;
      case 'copy':
        {
          const text = msg.text || msg.mediaUrl || '';
          if (!text) { toast('Нечего копировать'); break; }
          try {
            await navigator.clipboard.writeText(text);
            toast('Скопировано');
          } catch (_) {
            // fallback
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            toast('Скопировано');
          }
        }
        break;
      case 'pin':
        pinnedMessageIdByChat[chatId] = msgId;
        updatePinnedBar(chatId);
        toast('Сообщение закреплено');
        break;
      case 'forward': {
        // forward to "saved" or prompt for room
        const target = prompt('Введите ID комнаты для пересылки (например: general или saved):', 'saved');
        if (!target) break;
        const targetId = sanitizeRoomId(target);
        ensureChat(targetId, { name: targetId === 'saved' ? 'Сохранённые' : `Комната: ${targetId}`, type: targetId === 'saved' ? 'personal' : 'group', avatar: targetId === 'saved' ? '🔖' : targetId.slice(0,2).toUpperCase() });
        const fwd = buildBaseMessage({
          type: msg.type || 'text',
          text: msg.text || '',
          mediaUrl: msg.mediaUrl || '',
          fileName: msg.fileName || '',
          fileSize: msg.fileSize || 0,
        });
        fwd.forwardedFrom = msg.senderName || 'Пользователь';
        fwd.type = msg.type || 'text';
        fwd.mediaUrl = msg.mediaUrl || '';
        await dispatchMessageToChat(targetId, fwd);
        toast('Переслано в ' + targetId);
        renderChatList();
        break;
      }
      case 'edit':
        startEdit(msgId);
        break;
      case 'delete':
        if (!confirm('Удалить сообщение?')) break;
        deleteMessageLocal(chatId, msgId, { broadcast: !firebaseEnabled, persist: true });
        if (firebaseEnabled && firebaseDb) {
          try { await firebaseDb.ref(`rooms/${chatId}/messages/${msgId}`).update({ deleted: true, text: '', mediaUrl: '', type: 'text', editedAt: Date.now() }); } catch (e) { console.warn(e); }
        }
        renderMessages(chatId, { preserveScroll: true });
        renderChatList();
        break;
    }
  }

  async function dispatchMessageToChat(chatId, msg) {
    msg.chatId = chatId;
    const added = addMessageLocal(chatId, msg, { broadcast: !firebaseEnabled, persist: true });
    if (added && chatId === state.activeChatId) appendMessageNodeIfNeeded(msg, chatId);
    if (firebaseEnabled && firebaseDb) {
      try { await firebaseDb.ref(`rooms/${chatId}/messages/${msg.id}`).set(msg); } catch (e) { console.warn(e); }
    }
  }
  // -------------------- EMOJI --------------------
  const EMOJI = {
    smile: ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','🙂','🙃','😉','😌','😍','🥰','😘','😗','😙','😚','😋','😛','😝','😜','🤪','🤨','🧐','🤓','😎','🥳','🤩','😏','😒','😞','😔','😟','😕','🙁','☹️','😣','😖','😫','😩','🥺','😢','😭','😤','😠','😡','🤯','😳','🥶','🥵','😱','😨','😰','😥','😓','🤗','🤔','🤭','🤫','🤥','😶','😐','😑','😬','🙄','😯','😦','😧','😮','😲','🥱','😴','🤤','😪','😵','🤐','🥴','🤢','🤮','🤧','😷','🤒','🤕'],
    love: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💟','☮️','✨','⭐','🌟','💫','🔥','💥','💯','💤','💢','💬','👁️‍🗨️','🫶','💋','💌','🌹','🌷','🌸','🪷','🎀'],
    gestures: ['👍','👎','👌','🤌','🤏','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','👋','🤚','🖐','✋','🖖','👏','🙌','👐','🤲','🤝','🙏','✍️','💅','🤳','💪','🫵','🫰','✊','👊'],
    stuff: ['🎉','🎊','🎈','🎁','🎀','🏆','🥇','⚽','🏀','🎮','🎯','🎲','🎵','🎶','🎸','🎧','📱','💻','⌚','📷','🎬','🚀','✈️','🚗','🏠','🌍','⭐','🌙','🔥','☀️','🌈','🍕','🍔','🍟','🍩','🍰','☕','🍺','🍎','🌸','🐶','🐱','🦊','🐼','📎','📌','🔔','💡']
  };

  function renderEmoji(tab = 'smile') {
    emojiGrid.innerHTML = '';
    const list = EMOJI[tab] || EMOJI.smile;
    list.forEach(ch => {
      const b = document.createElement('button');
      b.className = 'emoji-item';
      b.type = 'button';
      b.textContent = ch;
      b.addEventListener('click', () => {
        insertAtCursor(messageInput, ch);
        autoResizeInput();
        messageInput.focus();
      });
      emojiGrid.appendChild(b);
    });
  }

  function insertAtCursor(input, text) {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    input.value = before + text + after;
    const pos = start + text.length;
    input.selectionStart = input.selectionEnd = pos;
  }

  function toggleEmojiPicker(force) {
    const show = typeof force === 'boolean' ? force : emojiPicker.classList.contains('hidden');
    emojiPicker.classList.toggle('hidden', !show);
    if (show) renderEmoji(qs('.emoji-tab.active')?.dataset.emojiTab || 'smile');
  }

  // -------------------- MEDIA VIEWER --------------------
  function openMediaViewer(msg) {
    const viewer = $('media-viewer');
    const body = $('media-viewer-body');
    const title = $('media-viewer-title');
    const dl = $('media-viewer-download');
    body.innerHTML = '';
    title.textContent = msg.fileName || (msg.type === 'video' ? 'Видео' : 'Фото');
    dl.href = msg.mediaUrl || '#';
    dl.download = msg.fileName || 'media';

    if (msg.type === 'video') {
      const v = document.createElement('video');
      v.src = msg.mediaUrl;
      v.controls = true;
      v.autoplay = true;
      body.appendChild(v);
    } else {
      const img = document.createElement('img');
      img.src = msg.mediaUrl;
      img.alt = msg.fileName || 'Фото';
      body.appendChild(img);
    }
    viewer.classList.remove('hidden');
  }
  function closeMediaViewer() {
    const viewer = $('media-viewer');
    $('media-viewer-body').innerHTML = '';
    viewer.classList.add('hidden');
  }

  // -------------------- SEARCH / MISC --------------------
  function updateMsgSearchCount(shown, total) {
    const el = $('msg-search-count');
    if (!msgSearchQuery) { el.textContent = ''; return; }
    el.textContent = `${shown} РёР· ${total}`;
  }

  function exportChat() {
    const chat = getActiveChat();
    if (!chat) return;
    const data = {
      exportedAt: new Date().toISOString(),
      chat: { id: chat.id, name: chat.name, type: chat.type },
      messages: (state.messagesByChat[chat.id] || []).map(m => ({
        id: m.id, ts: m.ts, time: new Date(m.ts).toISOString(), sender: m.senderName, senderId: m.senderId,
        type: m.type, text: m.text, fileName: m.fileName || '', mediaUrl: m.mediaUrl ? '[вложение]' : ''
      }))
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    downloadBlob(`chat-${chat.id}.json`, blob);
    toast('Чат экспортирован');
  }

  function autoResizeInput() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 180) + 'px';
  }

  // -------------------- SETTINGS / MODALS --------------------
  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function openSettings() {
    $('firebase-config-input').value = state.settings.firebaseConfig ? JSON.stringify(state.settings.firebaseConfig, null, 2) : '';
    setModeLabel();
    openModal('modal-settings');
  }

  function saveFirebaseConfig() {
    const raw = $('firebase-config-input').value.trim();
    if (!raw) {
      state.settings.firebaseConfig = null;
      saveState();
      initFirebaseFromState();
      subscribeToChat(state.activeChatId);
      toast('Firebase отключён. Используется локальный режим.');
      setModeLabel();
      return;
    }
    try {
      const cfg = JSON.parse(raw);
      if (!cfg.apiKey || !cfg.databaseURL) {
        toast('Нужны как минимум apiKey и databaseURL');
        return;
      }
      state.settings.firebaseConfig = cfg;
      saveState();
      const ok = initFirebaseFromState();
      if (ok) {
        subscribeToChat(state.activeChatId);
        toast('Firebase подключён');
        closeModal('modal-settings');
      }
    } catch (e) {
      toast('Ошибка: некорректный JSON');
    }
  }

  function clearFirebaseConfig() {
    $('firebase-config-input').value = '';
    state.settings.firebaseConfig = null;
    saveState();
    initFirebaseFromState();
    subscribeToChat(state.activeChatId);
    setModeLabel();
    toast('Конфиг Firebase удалён');
  }

  function openNewChatModal() {
    $('new-chat-name').value = '';
    $('new-chat-id').value = '';
    $('new-chat-type').value = 'group';
    openModal('modal-new-chat');
  }

  function createNewChat() {
    const name = $('new-chat-name').value.trim();
    const idRaw = $('new-chat-id').value.trim() || name;
    const type = $('new-chat-type').value;
    if (!name && !idRaw) { toast('Введите название или ID'); return; }
    const id = sanitizeRoomId(idRaw);
    if (!id) { toast('Некорректный ID'); return; }
    const existing = state.chats.find(c => c.id === id);
    if (existing) {
      toast('Чат с таким ID уже есть, открываю его');
      closeModal('modal-new-chat');
      openChat(id);
      return;
    }
    const chat = {
      id,
      name: name || id,
      type,
      avatar: type === 'personal' ? '👤' : (type === 'channel' ? '📢' : id.slice(0,2).toUpperCase()),
      color: makeColorFromString(id),
      createdAt: Date.now(),
      lastReadTs: Date.now(),
      pinned: false,
      muted: false,
    };
    state.chats.push(chat);
    state.messagesByChat[id] = [];
    saveState();
    renderChatList();
    closeModal('modal-new-chat');
    openChat(id);
    toast('Чат создан');
  }

  function openProfile() {
    syncProfileUI();
    openModal('modal-profile');
  }

  function saveProfile() {
    const name = $('profile-name').value.trim();
    if (!name) { toast('Имя не может быть пустым'); return; }
    state.profile.name = name;
    state.profile.about = $('profile-about').value.trim() || 'На связи';
    saveState();
    syncProfileUI();
    renderChatList();
    closeModal('modal-profile');
    toast('Профиль сохранён');
  }

  function logout() {
    if (!confirm('Выйти из аккаунта на этом устройстве? Сообщения останутся локально.')) return;
    state.profile.name = '';
    saveState();
    closeDrawer();
    showAuth();
  }

  function openDrawer() { $('drawer-overlay').classList.remove('hidden'); }
  function closeDrawer() { $('drawer-overlay').classList.add('hidden'); }

  // -------------------- WIRING --------------------
  function wireEvents() {
    // Auth
    loginBtn.addEventListener('click', completeLogin);
    loginName.addEventListener('keydown', (e) => { if (e.key === 'Enter') completeLogin(); });
    loginRoom.addEventListener('keydown', (e) => { if (e.key === 'Enter') completeLogin(); });
    avatarPicker.addEventListener('click', (e) => {
      const btn = e.target.closest('.avatar-option');
      if (!btn) return;
      qsa('.avatar-option', avatarPicker).forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
    });
    $('open-settings-auth').addEventListener('click', () => { openSettings(); });

    // Sidebar tabs
    qsa('.tab').forEach(tab => {
      tab.addEventListener('click', () => {
        qsa('.tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderChatList();
      });
    });

    // Search chats
    $('chat-search').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderChatList();
    });

    // Menu / drawer
    $('menu-btn').addEventListener('click', openDrawer);
    $('drawer-overlay').addEventListener('click', (e) => {
      if (e.target === $('drawer-overlay')) closeDrawer();
    });
    $('theme-toggle').addEventListener('click', toggleTheme);
    $('drawer-new-group').addEventListener('click', () => { closeDrawer(); openNewChatModal(); });
    $('drawer-profile').addEventListener('click', () => { closeDrawer(); openProfile(); });
    $('drawer-saved').addEventListener('click', () => { closeDrawer(); openChat('saved'); });
    $('drawer-settings').addEventListener('click', () => { closeDrawer(); openSettings(); });
    $('drawer-export').addEventListener('click', () => { closeDrawer(); exportChat(); });
    $('drawer-logout').addEventListener('click', logout);

    // New chat
    $('new-chat-btn').addEventListener('click', openNewChatModal);
    $('new-chat-create').addEventListener('click', createNewChat);

    // Header actions
    $('back-btn').addEventListener('click', () => { appEl.classList.remove('chat-open'); });
    $('search-msg-btn').addEventListener('click', () => {
      const bar = $('msg-search-bar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) $('msg-search-input').focus();
      else { msgSearchQuery = ''; $('msg-search-input').value = ''; renderMessages(state.activeChatId); }
    });
    $('msg-search-close').addEventListener('click', () => {
      msgSearchQuery = '';
      $('msg-search-input').value = '';
      $('msg-search-bar').classList.add('hidden');
      renderMessages(state.activeChatId);
    });
    $('msg-search-input').addEventListener('input', (e) => {
      msgSearchQuery = e.target.value;
      renderMessages(state.activeChatId);
    });
    $('call-btn').addEventListener('click', () => {
      toast('Звонки — демо-кнопка. Для реальных звонков нужен WebRTC/сигнальный сервер.');
    });
    $('chat-menu-btn').addEventListener('click', () => {
      const chat = getActiveChat();
      const action = prompt(`Чат: ${chat.name}\n\nВведите команду:\n1 - очистить чат локально\n2 - скопировать ID комнаты\n3 - закрепить/открепить чат`, '2');
      if (action === '1') {
        if (confirm('Очистить локальную историю этого чата?')) {
          state.messagesByChat[chat.id] = [];
          saveState();
          renderMessages(chat.id);
          renderChatList();
        }
      } else if (action === '2') {
        navigator.clipboard?.writeText(chat.id).then(() => toast('ID скопирован: ' + chat.id)).catch(() => toast('ID: ' + chat.id));
      } else if (action === '3') {
        chat.pinned = !chat.pinned;
        saveState();
        renderChatList();
        toast(chat.pinned ? 'Чат закреплён' : 'Чат откреплён');
      }
    });

    // Pinned bar
    $('pinned-close').addEventListener('click', (e) => {
      e.stopPropagation();
      delete pinnedMessageIdByChat[state.activeChatId];
      updatePinnedBar(state.activeChatId);
    });

    // Composer
    sendBtn.addEventListener('click', handleSend);
    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
      if (e.key === 'Escape') {
        cancelReply();
        cancelEdit();
        toggleEmojiPicker(false);
      }
    });
    messageInput.addEventListener('input', () => {
      autoResizeInput();
      clearTimeout(typingTimer);
      setTyping(true);
      typingTimer = setTimeout(() => setTyping(false), 1800);
    });
    messageInput.addEventListener('blur', () => {
      setTimeout(() => setTyping(false), 800);
    });

    attachBtn.addEventListener('click', openFilePicker);
    fileInput.addEventListener('change', (e) => handleFilesSelected(e.target.files));
    attachCancel.addEventListener('click', clearAttachments);
    replyCancel.addEventListener('click', () => { cancelReply(); cancelEdit(); });

    // Emoji
    emojiBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleEmojiPicker(); });
    qsa('.emoji-tab').forEach(tab => {
      tab.addEventListener('click', (e) => {
        e.stopPropagation();
        qsa('.emoji-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderEmoji(tab.dataset.emojiTab);
      });
    });
    document.addEventListener('click', (e) => {
      if (!emojiPicker.classList.contains('hidden') && !emojiPicker.contains(e.target) && e.target !== emojiBtn) {
        toggleEmojiPicker(false);
      }
      if (!$('context-menu').classList.contains('hidden') && !$('context-menu').contains(e.target)) {
        closeContextMenu();
      }
    });

    // Context menu actions
    $('context-menu').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      handleContextAction(btn.dataset.action);
    });

    // Scroll bottom
    messagesEl.addEventListener('scroll', updateScrollButton);
    scrollBottomBtn.addEventListener('click', () => scrollToBottom(true));

    // Modals
    qsa('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    qsa('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.add('hidden');
      });
    });

    // Settings
    $('firebase-save-btn').addEventListener('click', saveFirebaseConfig);
    $('firebase-clear-btn').addEventListener('click', clearFirebaseConfig);

    // Profile
    $('profile-save').addEventListener('click', saveProfile);

    // Media viewer
    $('media-viewer-close').addEventListener('click', closeMediaViewer);
    $('media-viewer').addEventListener('click', (e) => {
      if (e.target === $('media-viewer') || e.target === $('media-viewer-body')) closeMediaViewer();
    });

    // Global escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeMediaViewer();
        closeContextMenu();
        toggleEmojiPicker(false);
        closeDrawer();
        qsa('.modal-overlay').forEach(m => m.classList.add('hidden'));
      }
    });

    // Paste images
    document.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const files = items.filter(it => it.type && it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
      if (files.length) {
        handleFilesSelected(files);
      }
    });

    // Drag and drop
    document.addEventListener('dragover', (e) => { e.preventDefault(); });
    document.addEventListener('drop', (e) => {
      if (appEl.classList.contains('hidden')) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []).filter(f => isImageFile(f) || isVideoFile(f));
      if (files.length) handleFilesSelected(files);
    });

    // Periodic presence for firebase
    setInterval(() => {
      if (firebaseEnabled && firebaseDb && state.activeChatId) touchPresence(state.activeChatId);
    }, 15000);
  }

  // -------------------- INIT --------------------
  function seedDemoMessages() {
    const chatId = 'general';
    const arr = state.messagesByChat[chatId] || [];
    if (arr.length > 0) return;
    const t = Date.now() - 1000 * 60 * 25;
    const demo = [
      { id: uid(), ts: t, senderId: 'system_bot', senderName: 'OpenMessenger', senderAvatar: '🤖', chatId, type: 'service', text: 'Добро пожаловать в OpenMessenger!' },
      { id: uid(), ts: t + 60000, senderId: 'assistant_bot', senderName: 'Ассистент', senderAvatar: '🤖', chatId, type: 'text', text: 'Привет! Это демо-мессенджер в стиле Telegram.\n\nЧто уже работает:\n• отправка и получение сообщений в реальном времени (между вкладками)\n• фото и видео вложения\n• ответы, редактирование, удаление, пересылка\n• поиск, эмодзи, закрепы, тёмная тема\n\nЧтобы общаться между разными устройствами, подключите Firebase в настройках.', mediaUrl:'', fileName:'', fileSize:0, replyTo:null, forwardedFrom:'', editedAt:null, deleted:false },
      { id: uid(), ts: t + 120000, senderId: 'assistant_bot', senderName: 'Ассистент', senderAvatar: '🤖', chatId, type: 'text', text: 'Откройте эту страницу во второй вкладке, войдите под другим именем и напишите сообщение — оно появится здесь сразу.', mediaUrl:'', fileName:'', fileSize:0, replyTo:null, forwardedFrom:'', editedAt:null, deleted:false },
    ];
    state.messagesByChat[chatId] = demo;
    saveState();
  }

  function init() {
    applyTheme();
    initBroadcast();
    initFirebaseFromState();
    seedDemoMessages();

    // prepare auth defaults
    loginName.value = state.profile.name || '';
    loginRoom.value = state.ui.lastRoomDraft || 'general';
    qsa('.avatar-option', avatarPicker).forEach(btn => {
      btn.classList.toggle('selected', btn.dataset.avatar === (state.profile.avatar || '🦊'));
    });

    wireEvents();
    renderEmoji('smile');
    setModeLabel();

    // Auto-login if profile already has name
    if (state.profile.name && state.profile.name.trim()) {
      // ensure active chat exists
      ensureChat(state.activeChatId || 'general', { name: state.activeChatId === 'general' ? 'Общий чат' : `Комната: ${state.activeChatId}`, type: 'group', avatar: (state.activeChatId || 'general').slice(0,2).toUpperCase() });
      showApp();
    } else {
      showAuth();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

