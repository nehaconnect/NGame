import { createClient } from '@supabase/supabase-js';
import { brandMarkSvg, icon } from './icons.js';
import { esc } from './escape.js';
import { createRoomClient } from './room-client.js';
import { mountWaitingRoom } from './waiting-room.js';
import { renderWelcomeView } from './views/welcome-view.js';
import { renderCatalogueView } from './views/catalogue-view.js';
import { renderDetailsView } from './views/details-view.js';
import { renderProfileView } from './views/profile-view.js';
import { mountSoloView } from './views/solo-view.js';
import { renderAdminView } from './views/admin-view.js';
import { renderMixMatchRulesHtml, wireRulesDemo } from './games/mix-match-rules.js';
import { renderFenceDetailsView } from './games/fence/fence-details-view.js';
import { renderFenceSoloView } from './games/fence/fence-solo-view.js';

const appEl = document.querySelector('#app');
const notifPortalEl = document.querySelector('#notification-portal');
const modalPortalEl = document.querySelector('#modal-portal');
const toastEl = document.querySelector('#toast');
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;
const rpc = supabase ? createRoomClient(supabase) : null;

const enableRoomPreview = import.meta.env.VITE_ENABLE_ROOM_PREVIEW !== 'false';
const enableMatchPreview = import.meta.env.VITE_ENABLE_MATCH_PREVIEW !== 'false';

let disposeActiveView = () => {};
let toastTimer = null;
let lastNotifFocusEl = null;

const state = {
  view: 'welcome', // welcome | games | details | solo | rooms | profile | admin
  authMode: 'login', // login | register | reset | update
  activeGameId: 'mix-match',
  user: null,
  username: null,
  usernameLoading: false,
  busy: false,
  notice: '',
  catalogueFilter: 'all',
  detailsTab: 'rules',
  detailsExampleLayer: 0,
  profileTab: 'account',
  profile: null,
  history: [],
  fenceSoloStats: null,
  fenceProfileStats: null,
  roomsGameFilter: null,
  soloGuestHistory: [],
  notifications: { unread_count: 0, items: [] },
  notifOpen: false,
  notifBusyId: null,
  notifNotice: '',
  mobileMenuOpen: false,
  modal: null, // null | 'rules' | 'terms' | 'privacy' | 'help'
  pendingRoomCode: new URLSearchParams(location.search).get('room') || '',
  adminTab: 'overview',
  adminData: null,
  adminError: '',
  mfaRequired: false,
  mfaFactors: [],
  mfaSetup: null,
  wordModeration: [],
  preferredInput: localStorage.getItem('ngame_preferred_input') === 'glidewrite' ? 'glidewrite' : 'keyboard',
  prefs: {
    reducedMotion: localStorage.getItem('ngame_reduced_motion') === 'true',
    highContrast: localStorage.getItem('ngame_high_contrast') === 'true'
  }
};

function applyAccessibilityPrefs() {
  document.body.classList.toggle('reduced-motion', state.prefs.reducedMotion);
  document.body.classList.toggle('high-contrast', state.prefs.highContrast);
}

function showToast(msg) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

function notifyBrowserIfAllowed(title, body) {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && state.profile?.notif_push) {
    try { new Notification(title, { body }); } catch { /* ignore */ }
  }
}

function formatNotifAge(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(t).toLocaleDateString();
}

function updateTopbarBadge() {
  const bellBtn = appEl.querySelector('#notif-bell-btn');
  if (!bellBtn) return;
  const unread = state.notifications.unread_count || 0;
  bellBtn.setAttribute('aria-label', `Notifications (${unread} unread)`);
  let badge = bellBtn.querySelector('.notif-badge');
  if (unread > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'notif-badge';
      bellBtn.append(badge);
    }
    badge.textContent = String(unread);
  } else if (badge) {
    badge.remove();
  }
}

async function refreshNotifications({ notifyPush = false } = {}) {
  if (!rpc || !state.username) return;
  try {
    const prevUnread = state.notifications.unread_count || 0;
    const res = await rpc.getNotifications();
    if (res && Array.isArray(res.items)) {
      state.notifications = {
        unread_count: Number(res.unread_count) || 0,
        items: res.items
      };
      if (notifyPush && state.notifications.unread_count > prevUnread && state.profile?.notif_invites) {
        const latest = state.notifications.items[0];
        if (latest) notifyBrowserIfAllowed(latest.title, latest.body);
      }
      updateTopbarBadge();
      if (state.notifOpen) renderNotificationPortal();
      return;
    }
  } catch { /* fallback to legacy invitations */ }

  try {
    const invs = await rpc.getInvitations();
    state.notifications = {
      unread_count: invs.length,
      items: invs.map(i => ({
        id: `inv-${i.id}`,
        type: 'room_invite',
        title: `Room Invite from @${i.from_username}`,
        body: `Join room ${i.room_code} for Mix & Match.`,
        link_view: 'rooms',
        is_read: false,
        created_at: i.created_at,
        meta: { invitation_id: i.id, room_code: i.room_code, from_username: i.from_username, invitation_status: 'pending' }
      }))
    };
    updateTopbarBadge();
    if (state.notifOpen) renderNotificationPortal();
  } catch { /* ignore */ }
}

async function handlePreferredInputChange(nextMethod) {
  const clean = nextMethod === 'glidewrite' ? 'glidewrite' : 'keyboard';
  state.preferredInput = clean;
  localStorage.setItem('ngame_preferred_input', clean);
  if (state.user && state.username && rpc) {
    try {
      state.profile = await rpc.updateProfile({ preferred_input_method: clean });
    } catch { /* saved locally */ }
  }
}

async function loadAccountState(account) {
  if (!supabase || !rpc) return;
  const { data, error } = await supabase.rpc('get_my_username');
  if (state.user?.id !== account.id) return;
  state.usernameLoading = false;
  state.username = !error && typeof data === 'string' ? data : null;
  if (error) state.notice = 'Unable to load your username. Please sign out and try again.';

  if (state.username) {
    try {
      state.profile = await rpc.getProfile();
      if (state.profile) {
        if (state.profile.reduced_motion) state.prefs.reducedMotion = true;
        if (state.profile.high_contrast) state.prefs.highContrast = true;
        if (state.profile.preferred_input_method === 'glidewrite' || state.profile.preferred_input_method === 'keyboard') {
          state.preferredInput = state.profile.preferred_input_method;
          localStorage.setItem('ngame_preferred_input', state.preferredInput);
        }
        applyAccessibilityPrefs();
      }
    } catch { /* fallback */ }
    try { state.history = await rpc.getHistory(); } catch { state.history = []; }
    try { state.fenceSoloStats = await rpc.getFenceSoloStats(); } catch { state.fenceSoloStats = null; }
    try { state.fenceProfileStats = await rpc.getFenceProfileStats(); } catch { state.fenceProfileStats = null; }
    await refreshNotifications({ notifyPush: true });

    if (state.view === 'welcome') {
      state.view = state.pendingRoomCode ? 'rooms' : 'games';
    }
  }
  render();
}

async function refreshAdmin() {
  if (!rpc || !supabase) return;
  state.adminError = '';
  state.mfaRequired = false;
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData && aalData.currentLevel !== 'aal2') {
      state.mfaRequired = true;
      render();
      return;
    }
    state.adminData = await rpc.adminOverview();
  } catch (err) {
    if (err?.code === 'mfa_required') state.mfaRequired = true;
    else state.adminError = 'Admin data unavailable (requires admin authorization and latest migrations).';
  }
  render();
}

function closeModal() {
  state.modal = null;
  renderModalPortal();
}

function renderModalPortal() {
  if (!modalPortalEl) return;
  if (!state.modal) {
    modalPortalEl.innerHTML = '';
    return;
  }

  let content = '';
  let extraClass = '';
  if (state.modal === 'rules') {
    extraClass = 'modal-wide';
    content = `
      <div class="modal-head">
        <div><span class="eyebrow">Mix &amp; Match</span><h2 style="margin:4px 0 0;">Complete Rules &amp; How to Play</h2></div>
        <button class="btn btn-ghost btn-sm" type="button" id="close-global-modal">Close</button>
      </div>
      ${renderMixMatchRulesHtml({ activeLayer: state.detailsExampleLayer })}
    `;
  } else if (state.modal === 'terms') {
    content = `
      <div class="modal-head"><h2>Terms of Use</h2><button class="btn btn-ghost btn-sm" type="button" id="close-global-modal">Close</button></div>
      <p class="muted small">NGame is provided as a multi-game social puzzle platform. Do not abuse room codes, attempt unauthorized access, or submit harmful content. Free-tier availability is subject to quota limits.</p>
    `;
  } else if (state.modal === 'privacy') {
    content = `
      <div class="modal-head"><h2>Privacy Policy</h2><button class="btn btn-ghost btn-sm" type="button" id="close-global-modal">Close</button></div>
      <p class="muted small">Private email addresses and individual match histories are never shown to other players. Guest solo play and client-side GlideWrite handwriting recognition run strictly on your device. Product notifications use in-app alerts and optional browser push only.</p>
    `;
  } else {
    content = `
      <div class="modal-head"><h2>NGame Help</h2><button class="btn btn-ghost btn-sm" type="button" id="close-global-modal">Close</button></div>
      <p class="muted small">Explore games or play as Guest immediately, or sign in with Email/Password or Google to claim a permanent username, track private history, receive notifications, and host 12-player multiplayer rooms.</p>
    `;
  }

  modalPortalEl.innerHTML = `
    <div class="modal-backdrop modal-backdrop-portal" role="dialog" aria-modal="true">
      <div class="panel panel-cyan modal-dialog ${extraClass}">${content}</div>
    </div>
  `;
  modalPortalEl.querySelector('#close-global-modal')?.addEventListener('click', closeModal);
  modalPortalEl.querySelector('.modal-backdrop')?.addEventListener('click', e => {
    if (e.target.classList.contains('modal-backdrop')) closeModal();
  });
  if (state.modal === 'rules') wireRulesDemo(modalPortalEl);
}

function closeNotificationPortal({ restoreFocus = false } = {}) {
  if (!state.notifOpen) return;
  state.notifOpen = false;
  state.notifNotice = '';
  renderNotificationPortal();
  if (restoreFocus) {
    (appEl.querySelector('#notif-bell-btn') || lastNotifFocusEl)?.focus?.();
  }
}

function notifTypeIcon(type) {
  if (type === 'room_invite') return icon('rooms');
  if (type === 'match_result') return icon('trophy');
  if (type === 'match_update') return icon('activity');
  return icon('sparkle');
}

function renderNotificationPortal() {
  if (!notifPortalEl) return;
  if (!state.notifOpen || !state.username) {
    notifPortalEl.innerHTML = '';
    return;
  }

  const items = state.notifications.items || [];
  const unread = state.notifications.unread_count || 0;
  const bellRect = appEl.querySelector('#notif-bell-btn')?.getBoundingClientRect();
  const isMobile = window.innerWidth <= 640;
  let posStyle = '';
  if (!isMobile && bellRect) {
    const rightPx = Math.max(12, window.innerWidth - bellRect.right);
    const topPx = Math.round(bellRect.bottom + 10);
    posStyle = `top:${topPx}px;right:${rightPx}px;`;
  }

  notifPortalEl.innerHTML = `
    <div class="notif-overlay-root" id="notif-overlay-root">
      <div class="panel panel-cyan notif-portal-panel" style="${posStyle}" role="dialog" aria-label="Notifications" tabindex="-1">
        <div class="modal-head" style="margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <strong>Notifications</strong>
            ${unread > 0 ? `<span class="pill cyan">${unread} unread</span>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            ${unread > 0 ? `<button class="link-btn" type="button" id="notif-mark-all">Mark all read</button>` : ''}
            <button class="btn btn-ghost btn-sm" type="button" id="close-notif-btn">Close</button>
          </div>
        </div>

        ${state.notifNotice ? `<div class="notice error" style="margin-bottom:10px;">${esc(state.notifNotice)}</div>` : ''}

        <div class="notif-list">
          ${items.length ? items.map(n => {
            const invId = n.meta?.invitation_id;
            const invStatus = n.meta?.invitation_status;
            const isPendingInvite = n.type === 'room_invite' && invId && invStatus === 'pending';
            const roomCode = n.meta?.room_code;
            const busyThis = state.notifBusyId === n.id;

            return `
              <div class="notif-item ${n.is_read ? 'is-read' : 'is-unread'}" data-notif-row="${esc(n.id)}">
                <div class="notif-item-head" data-open-notif="${esc(n.id)}" role="button" tabindex="0">
                  <span class="notif-icon-wrap ${n.type}">${notifTypeIcon(n.type)}</span>
                  <div class="notif-item-copy">
                    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;">
                      <strong>${esc(n.title)}</strong>
                      <span class="small muted">${esc(formatNotifAge(n.created_at))}</span>
                    </div>
                    <p class="small muted" style="margin:3px 0 0;">${esc(n.body)}</p>
                  </div>
                  ${!n.is_read ? '<span class="unread-dot" aria-label="Unread"></span>' : ''}
                </div>

                <div class="notif-item-actions">
                  ${isPendingInvite ? `
                    <button class="btn btn-cyan btn-sm" type="button" data-accept-inv="${esc(invId)}" data-notif-id="${esc(n.id)}" data-inv-code="${esc(roomCode || '')}" ${busyThis ? 'disabled' : ''}>
                      ${busyThis ? 'Joining…' : 'Accept'}
                    </button>
                    <button class="btn btn-ghost btn-sm" type="button" data-decline-inv="${esc(invId)}" data-notif-id="${esc(n.id)}" ${busyThis ? 'disabled' : ''}>
                      Decline
                    </button>
                  ` : n.type === 'room_invite' && invStatus && invStatus !== 'pending' ? `
                    <span class="small muted">Invitation ${esc(invStatus)}</span>
                  ` : ''}
                  ${!n.is_read && !isPendingInvite ? `
                    <button class="link-btn small" type="button" data-mark-read="${esc(n.id)}">Mark as read</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('') : '<div class="notif-empty muted small">You have no notifications yet. Room invites, match results, and platform news appear here.</div>'}
        </div>
      </div>
    </div>
  `;

  notifPortalEl.querySelector('#close-notif-btn')?.addEventListener('click', () => closeNotificationPortal({ restoreFocus: true }));
  notifPortalEl.querySelector('#notif-mark-all')?.addEventListener('click', async () => {
    try { await rpc?.markAllNotificationsRead(); } catch { /* ignore */ }
    state.notifications.items = state.notifications.items.map(i => ({ ...i, is_read: true }));
    state.notifications.unread_count = 0;
    updateTopbarBadge();
    renderNotificationPortal();
  });

  notifPortalEl.querySelectorAll('[data-mark-read]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset.markRead;
      await markOneRead(id);
      renderNotificationPortal();
    });
  });

  async function markOneRead(id) {
    const target = state.notifications.items.find(i => i.id === id);
    if (!target || target.is_read) return;
    target.is_read = true;
    state.notifications.unread_count = Math.max(0, state.notifications.items.filter(i => !i.is_read).length);
    updateTopbarBadge();
    if (!String(id).startsWith('inv-')) {
      try { await rpc?.markNotificationRead(id); } catch { /* ignore */ }
    }
  }

  // Click notification -> mark read and navigate to actual destination
  notifPortalEl.querySelectorAll('[data-open-notif]').forEach(el => {
    const activate = async () => {
      const id = el.dataset.openNotif;
      const item = state.notifications.items.find(i => i.id === id);
      if (!item) return;
      await markOneRead(id);
      if (item.type === 'room_invite' && item.meta?.invitation_status === 'pending') {
        renderNotificationPortal();
        return; // Let user explicitly Accept or Decline pending invitation
      }
      state.notifOpen = false;
      renderNotificationPortal();
      if (item.link_view === 'profile' || item.type === 'match_result') {
        state.profileTab = 'history';
        state.view = 'profile';
      } else if (item.link_view === 'details') {
        state.view = 'details';
      } else if (item.link_view === 'rooms') {
        if (item.meta?.room_code && item.meta?.invitation_status === 'accepted') {
          state.pendingRoomCode = item.meta.room_code;
        }
        state.view = 'rooms';
      } else {
        state.view = 'games';
      }
      render();
    };
    el.addEventListener('click', activate);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  });

  // Accept invitation with room-full / room-closed / active-match conflict checks
  notifPortalEl.querySelectorAll('[data-accept-inv]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const invId = btn.dataset.acceptInv;
      const notifId = btn.dataset.notifId;
      const code = btn.dataset.invCode;
      state.notifBusyId = notifId;
      state.notifNotice = '';
      renderNotificationPortal();
      try {
        const res = await rpc?.respondInvitation(invId, 'accept');
        state.notifBusyId = null;
        if (res?.ok === false) {
          state.notifNotice = res.message || 'Could not join this invitation.';
          await refreshNotifications();
          renderNotificationPortal();
          return;
        }
        state.roomsGameFilter = null;
        state.pendingRoomCode = res?.code || code || '';
        state.notifOpen = false;
        state.view = 'rooms';
        await refreshNotifications();
        render();
      } catch {
        state.notifBusyId = null;
        try { await rpc?.dismissInvitation(invId, 'accepted'); } catch { /* fallback */ }
        state.roomsGameFilter = null;
        state.pendingRoomCode = code || '';
        state.notifOpen = false;
        state.view = 'rooms';
        render();
      }
    });
  });

  notifPortalEl.querySelectorAll('[data-decline-inv]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const invId = btn.dataset.declineInv;
      const notifId = btn.dataset.notifId;
      state.notifBusyId = notifId;
      renderNotificationPortal();
      try { await rpc?.respondInvitation(invId, 'decline'); }
      catch { try { await rpc?.dismissInvitation(invId, 'dismissed'); } catch { /* ignore */ } }
      state.notifBusyId = null;
      await refreshNotifications();
      renderNotificationPortal();
    });
  });
}

function render() {
  disposeActiveView();
  disposeActiveView = () => {};
  applyAccessibilityPrefs();

  const signedIn = !!state.user;
  const readyAccount = signedIn && !!state.username;
  const isWelcomeOnly = state.view === 'welcome' && !readyAccount;
  const unreadCount = state.notifications.unread_count || 0;

  appEl.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <button class="brand-btn" type="button" id="nav-brand">
          ${brandMarkSvg()}
          <span class="brand-word">NGame</span>
          <span class="brand-sub">Play · Learn · Compete</span>
        </button>

        ${!isWelcomeOnly ? `
          <nav class="topnav ${state.mobileMenuOpen ? 'open' : ''}" aria-label="Main navigation">
            <button class="nav-link ${state.view === 'games' || ((state.view === 'details' || state.view === 'solo') && state.activeGameId === 'building-fence') ? 'active' : ''}" type="button" data-nav="games">${icon('games')} Games</button>
            <button class="nav-link ${(state.view === 'details' || state.view === 'solo') && state.activeGameId !== 'building-fence' ? 'active' : ''}" type="button" data-nav="details">${icon('play')} Mix &amp; Match</button>
            <button class="nav-link ${state.view === 'rooms' ? 'active' : ''}" type="button" data-nav="rooms">${icon('rooms')} Rooms</button>
            <button class="nav-link ${state.view === 'profile' ? 'active' : ''}" type="button" data-nav="profile">${icon('profile')} Profile</button>
            ${state.profile?.is_admin ? `<button class="nav-link ${state.view === 'admin' ? 'active' : ''}" type="button" data-nav="admin">${icon('admin')} Admin</button>` : ''}
          </nav>

          <div class="topbar-actions">
            ${readyAccount ? `
              <button class="icon-pill" type="button" id="notif-bell-btn" aria-haspopup="dialog" aria-expanded="${state.notifOpen}" aria-label="Notifications (${unreadCount} unread)">
                ${icon('bell')}
                ${unreadCount > 0 ? `<span class="notif-badge">${unreadCount}</span>` : ''}
              </button>
            ` : ''}
            <button class="profile-pill" type="button" id="topbar-profile-btn">
              <span class="avatar-dot">${esc((state.username || 'G')[0].toUpperCase())}</span>
              <span>${readyAccount ? esc(state.username) : 'Guest'}</span>
            </button>
            <button class="icon-pill mobile-menu-btn" type="button" id="mobile-menu-btn" aria-label="Toggle menu">☰</button>
          </div>
        ` : `
          <div class="topbar-actions">
            <button class="nav-link" type="button" id="welcome-about-btn">About</button>
            <button class="nav-link" type="button" data-nav="games">Games</button>
            <button class="nav-link" type="button" id="welcome-help-btn">Help</button>
          </div>
        `}
      </header>

      <main id="main-content" style="flex:1;display:flex;flex-direction:column;"></main>

      <footer class="app-footer">
        <span>Made by <b>Niiir</b></span>
        <span class="small">NGame Gaming Platform · Accessible &amp; Server-Authoritative</span>
      </footer>
    </div>
  `;

  const mainEl = appEl.querySelector('#main-content');

  // Wire topbar
  appEl.querySelector('#nav-brand')?.addEventListener('click', () => {
    state.view = readyAccount ? 'games' : 'welcome';
    state.mobileMenuOpen = false;
    closeNotificationPortal();
    render();
  });
  appEl.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.nav;
      state.mobileMenuOpen = false;
      closeNotificationPortal();
      if (target === 'details') {
        state.activeGameId = 'mix-match';
      }
      if (target === 'rooms') {
        state.roomsGameFilter = null;
        if (!readyAccount) {
          state.view = 'welcome';
          state.notice = 'Sign in and claim a username to create or join multiplayer rooms.';
          render();
          return;
        }
      }
      state.view = target;
      if (target === 'admin') refreshAdmin();
      else render();
    });
  });
  appEl.querySelector('#topbar-profile-btn')?.addEventListener('click', () => { closeNotificationPortal(); state.view = 'profile'; render(); });
  appEl.querySelector('#mobile-menu-btn')?.addEventListener('click', () => { state.mobileMenuOpen = !state.mobileMenuOpen; render(); });
  appEl.querySelector('#notif-bell-btn')?.addEventListener('click', async e => {
    e.stopPropagation();
    lastNotifFocusEl = e.currentTarget;
    state.notifOpen = !state.notifOpen;
    state.notifNotice = '';
    if (state.notifOpen) {
      renderNotificationPortal();
      notifPortalEl.querySelector('.notif-portal-panel')?.focus?.();
      await refreshNotifications();
    } else {
      renderNotificationPortal();
    }
  });
  appEl.querySelector('#welcome-about-btn')?.addEventListener('click', () => { state.modal = 'help'; renderModalPortal(); });
  appEl.querySelector('#welcome-help-btn')?.addEventListener('click', () => { state.modal = 'help'; renderModalPortal(); });

  // Render active view
  if (state.view === 'welcome' || (signedIn && !state.username && !state.usernameLoading)) {
    const welcomeNotice = state.notice || (state.pendingRoomCode && !signedIn
      ? `Sign in or register to join room ${state.pendingRoomCode.toUpperCase()}.`
      : '');
    renderWelcomeView(mainEl, {
      mode: state.authMode,
      busy: state.busy,
      notice: welcomeNotice,
      clientConfigured: !!supabase,
      signedIn,
      username: state.username,
      usernameLoading: state.usernameLoading,
      requestedUsername: state.user?.user_metadata?.requested_username || ''
    }, {
      onGuestSolo: () => { state.catalogueFilter = 'guest'; state.view = 'games'; render(); },
      onExploreGames: () => { state.catalogueFilter = 'all'; state.view = 'games'; render(); },
      onOpenGame: id => { state.activeGameId = id || 'mix-match'; state.view = 'details'; render(); },
      onChangeAuthMode: m => { state.authMode = m; state.notice = ''; render(); },
      onOpenLegal: which => { state.modal = which; renderModalPortal(); },
      onClaimUsername: async desired => {
        const accountId = state.user?.id;
        state.busy = true;
        render();
        const { data, error } = await supabase.rpc('claim_username', { desired_username: desired });
        state.busy = false;
        if (state.user?.id !== accountId) return;
        if (error || data?.error || !data?.username) {
          state.notice = data?.error === 'unavailable' ? 'That username is already taken. Choose another.' : 'Unable to save username. Use 3–24 letters, digits, _ or -.';
          render();
        } else {
          state.username = data.username;
          state.notice = '';
          showToast(`Welcome, @${data.username}!`);
          await loadAccountState(state.user);
        }
      },
      onSubmitAuth: async ({ email, password, username }) => {
        if (state.busy || !supabase) return;
        state.busy = true;
        render();
        try {
          let result;
          if (state.authMode === 'register') {
            result = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin, data: { requested_username: username } } });
          } else if (state.authMode === 'reset') {
            result = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
          } else if (state.authMode === 'update') {
            result = await supabase.auth.updateUser({ password });
          } else {
            result = await supabase.auth.signInWithPassword({ email, password });
          }
          if (result.error) {
            state.notice = state.authMode === 'login' && result.error.code === 'email_not_confirmed'
              ? 'Please confirm your email before signing in. Check your inbox and spam folder.'
              : state.authMode === 'login'
                ? 'Unable to sign in. Check your email and password.'
                : 'The request could not be completed. Please try again.';
          } else if (state.authMode === 'register') {
            state.notice = 'Check your email for a verification link, then sign in.';
          } else if (state.authMode === 'reset') {
            state.notice = 'If an account exists, a reset link has been sent.';
          } else if (state.authMode === 'update') {
            await supabase.auth.signOut().catch(() => {});
            state.user = null;
            state.notice = 'Password updated. You may sign in now.';
            state.authMode = 'login';
          } else {
            state.notice = '';
          }
        } catch {
          state.notice = 'Unable to reach the account service. Please try again.';
        } finally {
          state.busy = false;
          render();
        }
      },
      onGoogleSignIn: async () => {
        if (state.busy || !supabase) return;
        state.busy = true;
        render();
        try {
          const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } });
          if (error) { state.notice = 'Google sign-in is unavailable. Please try again.'; state.busy = false; render(); }
        } catch {
          state.notice = 'Google sign-in is unavailable. Please try again.';
          state.busy = false;
          render();
        }
      },
      onResendVerification: async email => {
        if (!email || !supabase || state.busy) { state.notice = 'Enter your email address first.'; render(); return; }
        state.busy = true;
        render();
        try {
          const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin } });
          state.notice = error ? 'Unable to request a verification email right now.' : 'If verification is needed, check your inbox and spam folder.';
        } catch {
          state.notice = 'Unable to request a verification email right now.';
        } finally {
          state.busy = false;
          render();
        }
      }
    });
  } else if (state.view === 'games') {
    renderCatalogueView(mainEl, state, {
      onOpenMixMatchDetails: id => { state.activeGameId = id || 'mix-match'; state.view = 'details'; render(); },
      onQuickSolo: id => { state.activeGameId = id || 'mix-match'; state.view = 'solo'; render(); },
      onFilterChange: f => { state.catalogueFilter = f; render(); },
      onOpenRooms: () => { state.roomsGameFilter = null; state.view = 'rooms'; render(); }
    });
  } else if (state.view === 'details') {
    if (state.activeGameId === 'building-fence') {
      renderFenceDetailsView(mainEl, {
        isGuest: !readyAccount,
        soloStats: state.fenceSoloStats,
        onBackToCatalogue: () => { state.view = 'games'; render(); },
        onPlaySolo: () => { state.view = 'solo'; render(); },
        onPlayMultiplayer: () => {
          if (!readyAccount) {
            state.view = 'welcome';
            state.notice = 'Sign in and claim a username to play multiplayer with friends.';
          } else {
            state.roomsGameFilter = 'building_fence';
            state.view = 'rooms';
          }
          render();
        }
      });
    } else {
      renderDetailsView(mainEl, state, {
        onBackToGames: () => { state.view = 'games'; render(); },
        onPlaySolo: () => { state.view = 'solo'; render(); },
        onPlayFriends: () => {
          if (!readyAccount) {
            state.view = 'welcome';
            state.notice = 'Sign in and claim a username to play multiplayer with friends.';
          } else {
            state.roomsGameFilter = 'mix_match';
            state.view = 'rooms';
          }
          render();
        },
        onTabChange: t => { state.detailsTab = t; render(); },
        onDemoLayer: idx => { state.detailsExampleLayer = idx; render(); }
      });
    }
  } else if (state.view === 'solo') {
    if (state.activeGameId === 'building-fence') {
      const soloCtrl = renderFenceSoloView(mainEl, {
        isGuest: !readyAccount,
        soloStats: state.fenceSoloStats,
        onExit: () => { state.view = 'details'; render(); },
        onRecordCompletion: async payload => {
          if (!readyAccount || !rpc) return;
          try {
            await rpc.recordFenceSoloCompletion(payload);
            state.fenceSoloStats = await rpc.getFenceSoloStats();
            state.fenceProfileStats = await rpc.getFenceProfileStats();
          } catch { /* fallback if migration pending */ }
        }
      });
      disposeActiveView = () => soloCtrl?.destroy?.();
    } else {
      disposeActiveView = mountSoloView(mainEl, {
        username: state.username || 'Guest',
        isGuest: !readyAccount,
        preferredInput: state.preferredInput,
        onChangePreferredInput: handlePreferredInputChange,
        onOpenRules: () => { state.modal = 'rules'; renderModalPortal(); },
        onBack: () => { state.view = 'details'; render(); },
        onMatchFinished: async summary => {
          if (!readyAccount || !rpc) {
            state.soloGuestHistory.unshift({
              played_at: new Date().toISOString(),
              mode: 'Solo (Guest)',
              language: summary.language,
              word_count: summary.word_count,
              outcome: summary.completed ? 'Completed' : 'Ended Early',
              score: summary.score,
              counts_toward_lifetime: false
            });
            return;
          }
          try {
            await rpc.recordSoloMatch(summary);
            state.profile = await rpc.getProfile();
            state.history = await rpc.getHistory();
            await refreshNotifications();
          } catch { /* fallback if migration pending */ }
        }
      });
    }
  } else if (state.view === 'rooms') {
    if (!readyAccount || !supabase || !enableRoomPreview) {
      mainEl.innerHTML = `<div class="panel panel-purple"><h2>Multiplayer Rooms</h2><p class="muted">${!readyAccount ? 'Please sign in and claim your username first.' : 'Room preview is disabled in environment settings.'}</p></div>`;
    } else {
      disposeActiveView = mountWaitingRoom(mainEl, supabase, {
        enableMatches: enableMatchPreview,
        userId: state.user.id,
        initialCode: state.pendingRoomCode,
        gameFilter: state.roomsGameFilter,
        preferredInput: state.preferredInput,
        onChangePreferredInput: handlePreferredInputChange,
        onOpenRules: () => { state.modal = 'rules'; renderModalPortal(); },
        onBackToCatalogue: () => { state.view = 'games'; render(); }
      });
      state.pendingRoomCode = '';
      if (location.search.includes('room=')) {
        try {
          const cleanUrl = new URL(location.href);
          cleanUrl.searchParams.delete('room');
          history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
        } catch {}
      }
    }
  } else if (state.view === 'profile') {
    renderProfileView(mainEl, {
      ...state,
      pushStatus: typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
    }, {
      onProfileTab: async t => {
        state.profileTab = t;
        if (t === 'privacy' && supabase && state.user) {
          try {
            const { data } = await supabase.auth.mfa.listFactors();
            state.mfaFactors = data?.totp || [];
          } catch { state.mfaFactors = []; }
        }
        render();
      },
      onGoWelcome: () => { state.view = 'welcome'; render(); },
      onGoRooms: () => { state.view = 'rooms'; render(); },
      onLogout: async () => {
        if (!supabase) return;
        const { error } = await supabase.auth.signOut();
        state.user = null;
        state.username = null;
        state.profile = null;
        state.history = [];
        state.fenceSoloStats = null;
        state.fenceProfileStats = null;
        state.notifications = { unread_count: 0, items: [] };
        state.notifOpen = false;
        state.view = 'welcome';
        state.notice = error ? 'Signed out locally.' : 'You are signed out.';
        render();
      },
      onSaveDisplayName: async display_name => {
        try {
          state.profile = await rpc.updateProfile({ display_name });
          showToast('Display name saved.');
        } catch { showToast('Could not update profile.'); }
        render();
      },
      onChangePassword: async pw => {
        try {
          const { error } = await supabase.auth.updateUser({ password: pw });
          showToast(error ? 'Could not update password.' : 'Password updated.');
        } catch { showToast('Could not update password.'); }
      },
      onToggleProfilePref: async keyName => {
        const nextVal = !(state.profile?.[keyName] ?? true);
        try {
          state.profile = await rpc.updateProfile({ [keyName]: nextVal });
          showToast('Preference saved.');
        } catch { showToast('Could not save preference.'); }
        render();
      },
      onChangePreferredInput: async nextMethod => {
        await handlePreferredInputChange(nextMethod);
        showToast(`Default input set to ${nextMethod === 'glidewrite' ? 'GlideWrite' : 'Keyboard'}.`);
        render();
      },
      onToggleA11y: async keyName => {
        state.prefs[keyName] = !state.prefs[keyName];
        localStorage.setItem(keyName === 'reducedMotion' ? 'ngame_reduced_motion' : 'ngame_high_contrast', String(state.prefs[keyName]));
        applyAccessibilityPrefs();
        if (readyAccount && rpc) {
          try {
            state.profile = await rpc.updateProfile({
              reduced_motion: state.prefs.reducedMotion,
              high_contrast: state.prefs.highContrast
            });
          } catch { /* saved locally */ }
        }
        render();
      },
      onRequestPush: async () => {
        if (typeof Notification === 'undefined') { showToast('Browser notifications are not supported here.'); return; }
        const perm = await Notification.requestPermission();
        if (perm === 'granted' && readyAccount && rpc) {
          try { state.profile = await rpc.updateProfile({ notif_push: true }); } catch { /* ignore */ }
        }
        showToast(`Notification permission: ${perm}`);
        render();
      },
      onEnrollMfa: async () => {
        if (!supabase) return;
        try {
          const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'NGame Authenticator' });
          if (error) { showToast('Could not start MFA enrollment.'); return; }
          state.mfaSetup = { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
          render();
        } catch { showToast('MFA unavailable.'); }
      },
      onVerifyMfa: async code => {
        if (!supabase || !state.mfaSetup) return;
        try {
          const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId: state.mfaSetup.factorId });
          if (chErr) { showToast('Challenge failed.'); return; }
          const { error: vErr } = await supabase.auth.mfa.verify({ factorId: state.mfaSetup.factorId, challengeId: ch.id, code });
          if (vErr) { showToast('Invalid MFA code.'); return; }
          state.mfaSetup = null;
          const { data } = await supabase.auth.mfa.listFactors();
          state.mfaFactors = data?.totp || [];
          showToast('MFA verified.');
          render();
        } catch { showToast('Verification failed.'); }
      },
      onExportData: () => {
        const blob = new Blob([JSON.stringify({ username: state.username, profile: state.profile, history: state.history }, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `ngame-${state.username || 'player'}-history.json`;
        a.click();
        URL.revokeObjectURL(a.href);
      },
      onDeleteAccount: () => {
        if (!window.confirm('Account deletion permanently removes your profile, history, and username. Confirm deletion request?')) return;
        showToast('Self-service account deletion requires a privileged Auth admin Edge Function; contact support or verify admin setup.');
      }
    });
  } else if (state.view === 'admin') {
    renderAdminView(mainEl, state, {
      onAdminTab: t => { state.adminTab = t; render(); },
      onRefreshAdmin: refreshAdmin,
      onSweepDue: async () => {
        try {
          const res = await rpc.adminSweepDue();
          showToast(`Cleaned ${res.cleaned ?? 0} session(s).`);
          await refreshAdmin();
        } catch { showToast('Sweep failed.'); }
      },
      onAdminEndMatch: async mid => {
        try {
          await rpc.adminEndMatch(mid);
          showToast('Match ended.');
          await refreshAdmin();
        } catch { showToast('Could not end match.'); }
      },
      onLoadWords: async (lang, lvl) => {
        try {
          state.wordModeration = await rpc.adminListWords(lang, lvl);
          render();
        } catch { showToast('Could not load word list.'); }
      },
      onToggleWord: async (wid, disable) => {
        try {
          await rpc.adminToggleWord(wid, disable);
          state.wordModeration = state.wordModeration.map(w => w.id === wid ? { ...w, disabled: disable } : w);
          render();
        } catch { showToast('Could not update word status.'); }
      },
      onVerifyAdminMfa: async code => {
        try {
          const { data } = await supabase.auth.mfa.listFactors();
          const factor = (data?.totp || []).find(f => f.status === 'verified');
          if (!factor) { state.adminError = 'Enroll a verified TOTP factor in Profile → Privacy & Security first.'; render(); return; }
          const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId: factor.id });
          if (chErr) { state.adminError = 'Challenge failed.'; render(); return; }
          const { error: vErr } = await supabase.auth.mfa.verify({ factorId: factor.id, challengeId: ch.id, code });
          if (vErr) { state.adminError = 'Invalid authenticator code.'; render(); return; }
          await refreshAdmin();
        } catch {
          state.adminError = 'MFA verification failed.';
          render();
        }
      }
    });
  }

  renderNotificationPortal();
  renderModalPortal();
}

// Global Escape + outside-click closing for Notification Portal and Modal Portal
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (state.modal) closeModal();
    else if (state.notifOpen) closeNotificationPortal({ restoreFocus: true });
  }
});

document.addEventListener('click', e => {
  if (!state.notifOpen) return;
  const target = e.target;
  if (target.closest?.('#notif-bell-btn')) return;
  if (target.closest?.('.notif-portal-panel')) return;
  closeNotificationPortal();
});

// Bounded light background refresh for notifications (never polls during hidden tabs)
setInterval(() => {
  if (document.visibilityState === 'visible' && state.username && !state.busy) {
    refreshNotifications({ notifyPush: true });
  }
}, 25000);

if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' && state.user?.id === session?.user?.id) return;
    const previousId = state.user?.id;
    state.user = session?.user ?? null;
    if (event === 'PASSWORD_RECOVERY') state.authMode = 'update';
    if (state.authMode === 'update') state.user = null;
    if (state.user?.id !== previousId) {
      state.username = null;
      state.profile = null;
      state.history = [];
      state.notifications = { unread_count: 0, items: [] };
      state.notifOpen = false;
      state.usernameLoading = !!state.user;
      if (state.user) {
        const account = state.user;
        setTimeout(() => loadAccountState(account), 0);
      } else {
        state.view = 'welcome';
      }
    }
    render();
  });
}

render();
