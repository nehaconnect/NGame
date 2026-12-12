import { icon } from '../icons.js';
import { esc } from '../escape.js';

export function renderAdminView(container, state, handlers) {
  const { user, profile, adminData, adminError, adminTab = 'overview', mfaRequired = false, wordModeration = [] } = state;

  if (!user || !profile?.is_admin) {
    container.innerHTML = `
      <section class="panel panel-magenta" style="max-width:620px;margin:24px auto;text-align:center;">
        <span class="eyebrow">Restricted Area</span>
        <h1 style="font-family:var(--font-display);">Administrator Access Required</h1>
        <p class="muted">This area is restricted to authorized Game Administrators verified with server-side roles and multi-factor authentication. Ordinary room hosts and players cannot access admin controls.</p>
      </section>
    `;
    return;
  }

  if (mfaRequired) {
    container.innerHTML = `
      <section class="panel panel-cyan" style="max-width:520px;margin:24px auto;">
        <span class="eyebrow">MFA Verification</span>
        <h2 style="margin-top:6px;">Verify Authenticator Code</h2>
        <p class="muted small">Administrator operations require an <code>aal2</code> verified session. Enter the 6-digit code from your authenticator app.</p>
        ${adminError ? `<div class="alert error">${esc(adminError)}</div>` : ''}
        <form id="admin-mfa-form">
          <div class="field">
            <label for="admin-mfa-code">6-digit TOTP code</label>
            <input class="input mono" id="admin-mfa-code" maxlength="6" required autocomplete="one-time-code" />
          </div>
          <button class="btn btn-cyan btn-full" type="submit">Verify &amp; Unlock Admin</button>
        </form>
      </section>
    `;
    container.querySelector('#admin-mfa-form').addEventListener('submit', e => {
      e.preventDefault();
      handlers.onVerifyAdminMfa(container.querySelector('#admin-mfa-code').value.trim());
    });
    return;
  }

  const stats = adminData?.stats || {};
  const rooms = Array.isArray(adminData?.active_rooms) ? adminData.active_rooms : [];
  const logs = Array.isArray(adminData?.recent_logs) ? adminData.recent_logs : [];

  container.innerHTML = `
    <section class="workspace-layout">
      <aside class="panel sidebar">
        <div>
          <span class="pill purple" style="margin-bottom:14px;">${icon('admin')} Game Admin</span>
          <nav class="side-nav" aria-label="Admin sections">
            <button class="side-link ${adminTab === 'overview' ? 'active' : ''}" type="button" data-atab="overview">${icon('admin')} Overview</button>
            <button class="side-link ${adminTab === 'rooms' ? 'active' : ''}" type="button" data-atab="rooms">${icon('rooms')} Active Rooms (${rooms.length})</button>
            <button class="side-link ${adminTab === 'words' ? 'active' : ''}" type="button" data-atab="words">${icon('games')} Word Assets</button>
            <button class="side-link ${adminTab === 'logs' ? 'active' : ''}" type="button" data-atab="logs">${icon('history')} Audit Logs</button>
          </nav>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" id="admin-refresh-btn">Refresh Data</button>
      </aside>

      <div class="panel panel-purple">
        <div class="modal-head">
          <div>
            <span class="eyebrow">Operations &amp; Safety</span>
            <h1 style="font-family:var(--font-display);margin:4px 0 0;">Admin Dashboard</h1>
          </div>
          <button class="btn btn-cyan btn-sm" type="button" id="admin-sweep-btn">Sweep Abandoned &amp; Expired</button>
        </div>

        ${adminError ? `<div class="alert error">${esc(adminError)}</div>` : ''}

        ${adminTab === 'overview' ? `
          <div class="stats-row">
            <div class="stat-card"><div class="small muted">Active Rooms</div><div class="stat-num">${stats.active_room_count ?? '—'}</div></div>
            <div class="stat-card"><div class="small muted">Active Matches</div><div class="stat-num">${stats.active_match_count ?? '—'}</div></div>
            <div class="stat-card"><div class="small muted">Active Seats</div><div class="stat-num">${stats.active_seats ?? '—'}</div></div>
            <div class="stat-card"><div class="small muted">Registered Players</div><div class="stat-num">${stats.registered_players ?? '—'}</div></div>
          </div>

          <div class="panel" style="margin-bottom:16px;">
            <h3 style="margin-top:0;">Service Health &amp; Telemetry</h3>
            <p class="muted small">Supabase Free / Vercel Hobby usage telemetry is not streamed into the database to keep storage low. Only bounded operational counts and audit logs are recorded. Player scores cannot be edited by admins.</p>
          </div>

          <div class="panel panel-magenta">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <h3 style="margin:0;">Coming in Future Twists</h3>
              <span class="pill purple">Coming Soon</span>
            </div>
            <div class="twists-grid">
              <div class="stat-card"><strong>Team Battle</strong><p class="small muted" style="margin:6px 0 0;">Future team scoring mode.</p></div>
              <div class="stat-card"><strong>Time Twist</strong><p class="small muted" style="margin:6px 0 0;">Future special round timers.</p></div>
              <div class="stat-card"><strong>Power Cards</strong><p class="small muted" style="margin:6px 0 0;">Future tactical modifiers.</p></div>
              <div class="stat-card"><strong>Custom Sets</strong><p class="small muted" style="margin:6px 0 0;">Future curated custom packs.</p></div>
            </div>
          </div>
        ` : adminTab === 'rooms' ? `
          <h2 style="margin-top:0;">Active Rooms &amp; Matches</h2>
          ${rooms.length ? `
            <table class="data-table">
              <thead><tr><th>Code</th><th>Game</th><th>Players</th><th>Match Phase</th><th>Lang / Diff</th><th>Action</th></tr></thead>
              <tbody>
                ${rooms.map(r => `
                  <tr>
                    <td class="mono"><strong>${esc(r.code)}</strong> ${r.is_own_room ? '<span class="pill cyan">Your Room</span>' : ''}</td>
                    <td><span class="pill ${r.game_type === 'building_fence' ? 'purple' : 'cyan'}">${r.game_type === 'building_fence' ? 'Building a Fence' : 'Mix & Match'}</span></td>
                    <td>${r.online_count} online / ${r.member_count} total</td>
                    <td>${esc(r.match_phase || 'Waiting')}</td>
                    <td>${esc((r.language || '—').toUpperCase())}</td>
                    <td>
                      ${r.match_id ? `<button class="btn btn-danger btn-sm" type="button" data-end-match="${esc(r.match_id)}">End Session</button>` : '—'}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<div class="alert">No active rooms right now.</div>'}
        ` : adminTab === 'words' ? `
          <h2 style="margin-top:0;">Word Moderation</h2>
          <p class="muted small">Disable problematic words immediately without altering match scores.</p>
          <form id="admin-word-filter" class="answer-bar" style="margin-bottom:14px;">
            <select class="input" id="aw-lang" style="max-width:160px;">
              <option value="en">English</option><option value="es">Spanish</option><option value="hi">Hindi</option><option value="ko">Korean</option>
            </select>
            <input class="input" id="aw-lvl" type="number" min="1" max="10" value="2" style="max-width:100px;" />
            <button class="btn btn-cyan" type="submit">Load Words</button>
          </form>
          ${wordModeration.length ? `
            <table class="data-table">
              <thead><tr><th>Word</th><th>Source</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${wordModeration.map(w => `
                  <tr>
                    <td><strong>${esc(w.answer)}</strong></td>
                    <td class="small muted">${esc(w.source)}</td>
                    <td>${w.disabled ? '<span class="pill error">Disabled</span>' : '<span class="pill success">Active</span>'}</td>
                    <td><button class="btn btn-ghost btn-sm" type="button" data-toggle-word="${esc(w.id)}" data-disable="${!w.disabled}">${w.disabled ? 'Enable' : 'Disable'}</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<p class="muted small">Select a language and level to inspect curated words.</p>'}
        ` : `
          <h2 style="margin-top:0;">Administrative Audit Log</h2>
          ${logs.length ? `
            <table class="data-table">
              <thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
              <tbody>
                ${logs.map(l => `
                  <tr>
                    <td class="small muted">${esc(new Date(l.created_at).toLocaleString())}</td>
                    <td><strong>${esc(l.action)}</strong></td>
                    <td class="mono small">${esc(l.target_id || '—')}</td>
                    <td class="small muted">${esc(JSON.stringify(l.details || {}))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<div class="alert">No administrative actions logged yet.</div>'}
        `}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-atab]').forEach(b => b.addEventListener('click', () => handlers.onAdminTab(b.dataset.atab)));
  container.querySelector('#admin-refresh-btn')?.addEventListener('click', handlers.onRefreshAdmin);
  container.querySelector('#admin-sweep-btn')?.addEventListener('click', handlers.onSweepDue);
  container.querySelectorAll('[data-end-match]').forEach(b => b.addEventListener('click', () => handlers.onAdminEndMatch(b.dataset.endMatch)));
  container.querySelector('#admin-word-filter')?.addEventListener('submit', e => {
    e.preventDefault();
    handlers.onLoadWords(container.querySelector('#aw-lang').value, Number(container.querySelector('#aw-lvl').value));
  });
  container.querySelectorAll('[data-toggle-word]').forEach(b => b.addEventListener('click', () => {
    handlers.onToggleWord(b.dataset.toggleWord, b.dataset.disable === 'true');
  }));
}
