import { icon } from '../icons.js';
import { esc } from '../escape.js';

export function renderProfileView(container, state, handlers) {
  const { user, username, profile, history, soloGuestHistory, fenceProfileStats, profileTab = 'account', pushStatus, mfaFactors = [], mfaSetup = null } = state;
  const isGuest = !user;
  const displayName = profile?.display_name || username || 'Guest Player';
  const soloScore = isGuest
    ? soloGuestHistory.filter(h => h.counts_toward_lifetime).reduce((s, h) => s + h.score, 0)
    : (profile?.solo_lifetime_score ?? 0);
  const multiScore = isGuest ? 0 : (profile?.multiplayer_lifetime_score ?? 0);
  const rows = isGuest ? soloGuestHistory : (history || []);
  const fenceRows = fenceProfileStats?.recent_matches || [];

  container.innerHTML = `
    <section class="workspace-layout">
      <aside class="panel sidebar">
        <div>
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
            <span class="avatar-dot" style="width:44px;height:44px;font-size:1.1rem;">${esc((username || 'G')[0].toUpperCase())}</span>
            <div>
              <div style="font-weight:800;">${esc(displayName)}</div>
              <div class="small muted">${isGuest ? 'Guest session (local only)' : `@${esc(username || 'unnamed')}`}</div>
            </div>
          </div>

          <div class="stat-card" style="margin-bottom:10px;padding:12px;">
            <div class="small muted">${isGuest ? 'Guest Session Score' : 'Solo Lifetime Score'}</div>
            <div class="stat-num" style="font-size:1.45rem;">${soloScore}</div>
          </div>
          ${!isGuest ? `
            <div class="stat-card" style="margin-bottom:16px;padding:12px;">
              <div class="small muted">Multiplayer Lifetime Score</div>
              <div class="stat-num" style="font-size:1.45rem;color:var(--purple);">${multiScore}</div>
            </div>
          ` : '<p class="small muted">Guest scores stay on this device and never transfer to registered accounts.</p>'}

          <nav class="side-nav" aria-label="Profile sections">
            <button class="side-link ${profileTab === 'account' ? 'active' : ''}" type="button" data-ptab="account">${icon('profile')} Account</button>
            <button class="side-link ${profileTab === 'history' ? 'active' : ''}" type="button" data-ptab="history">${icon('history')} Match History</button>
            <button class="side-link ${profileTab === 'notifications' ? 'active' : ''}" type="button" data-ptab="notifications">${icon('bell')} Notifications</button>
            <button class="side-link ${profileTab === 'preferences' ? 'active' : ''}" type="button" data-ptab="preferences">${icon('accessibility')} Accessibility</button>
            <button class="side-link ${profileTab === 'privacy' ? 'active' : ''}" type="button" data-ptab="privacy">${icon('lock')} Privacy &amp; Security</button>
          </nav>
        </div>
        ${!isGuest ? `<button class="side-link" type="button" id="profile-logout-btn">${icon('logout')} Log Out</button>` : ''}
      </aside>

      <div class="panel panel-purple">
        ${profileTab === 'account' ? `
          <h2 style="margin-top:0;">Account Details</h2>
          ${isGuest ? `
            <div class="alert">You are playing as a Guest. Sign in or create an account to save permanent history, lifetime scores, and join multiplayer rooms.</div>
            <button class="btn btn-cyan" type="button" id="guest-signin-btn">Sign In / Register</button>
          ` : `
            <div class="profile-grid">
              <div>
                <div class="field">
                  <label for="prof-username">Permanent Username (read-only)</label>
                  <div class="input-wrap">
                    <input class="input" id="prof-username" readonly value="${esc(username || '')}" />
                    <span class="input-eye" title="Permanent unique username">${icon('lock')}</span>
                  </div>
                </div>
                <div class="field">
                  <label for="prof-email">Private Email (visible only to you)</label>
                  <input class="input" id="prof-email" readonly value="${esc(user?.email || '')}" />
                </div>
                <form id="display-name-form">
                  <div class="field">
                    <label for="prof-display">Display Name</label>
                    <input class="input" id="prof-display" maxlength="40" value="${esc(profile?.display_name || '')}" placeholder="Optional display name" />
                  </div>
                  <button class="btn btn-cyan" type="submit">Save Display Name</button>
                </form>
              </div>
              <div>
                <h3 style="margin-top:0;">Change Password</h3>
                <form id="change-pw-form">
                  <div class="field">
                    <label for="new-pw">New Password</label>
                    <input class="input" id="new-pw" type="password" minlength="8" required placeholder="At least 8 characters" />
                  </div>
                  <button class="btn btn-purple" type="submit">Update Password</button>
                </form>
                <div class="controls-bar" style="margin-top:18px;">
                  <button class="btn btn-ghost" type="button" id="prof-go-rooms">${icon('rooms')} Go to Rooms</button>
                </div>
              </div>
            </div>
          `}
        ` : profileTab === 'history' ? `
          <h2 style="margin-top:0;">Mix &amp; Match History</h2>
          <p class="muted small">Only completed Mix &amp; Match matches contribute to Mix &amp; Match lifetime scores.</p>
          ${rows.length ? `
            <table class="data-table">
              <thead><tr><th>Date</th><th>Mode</th><th>Lang</th><th>Words</th><th>Outcome</th><th>Score</th><th>Lifetime</th></tr></thead>
              <tbody>
                ${rows.map(r => `
                  <tr>
                    <td>${esc(new Date(r.played_at || r.created_at).toLocaleDateString())}</td>
                    <td>${esc(r.mode)}</td>
                    <td>${esc((r.language || 'en').toUpperCase())}</td>
                    <td>${esc(r.word_count ?? '—')}</td>
                    <td>${esc(r.outcome || 'Ended')}</td>
                    <td class="mono">${esc(r.score)}</td>
                    <td>${r.counts_toward_lifetime ? 'Included' : 'Excluded'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : '<div class="alert">No Mix &amp; Match matches recorded yet.</div>'}

          <div style="margin-top:26px;padding-top:18px;border-top:1px solid var(--border-subtle);">
            <h2 style="margin-top:0;">Building a Fence Statistics &amp; History</h2>
            <p class="muted small">Tracked separately from Mix &amp; Match scores. Distinguishes unassisted vs assisted solo solves and competitive rankings.</p>
            ${fenceProfileStats ? `
              <div class="stats-row" style="margin-bottom:14px;">
                <div class="stat-card"><div class="small muted">Solo Solved</div><div class="stat-num">${fenceProfileStats.solo_completed ?? 0}</div><div class="small muted">${fenceProfileStats.solo_unassisted ?? 0} unassisted</div></div>
                <div class="stat-card"><div class="small muted">Multiplayer Wins</div><div class="stat-num" style="color:var(--purple);">${fenceProfileStats.multiplayer_wins ?? 0}</div><div class="small muted">${fenceProfileStats.multiplayer_played ?? 0} played</div></div>
                <div class="stat-card"><div class="small muted">Beginner 5&times;5</div><div class="stat-num">${fenceProfileStats.by_difficulty?.beginner?.solved ?? 0}/60</div></div>
                <div class="stat-card"><div class="small muted">Challenge 10&times;10</div><div class="stat-num">${fenceProfileStats.by_difficulty?.challenge?.solved ?? 0}/40</div></div>
              </div>
              ${fenceRows.length ? `
                <table class="data-table">
                  <thead><tr><th>Date</th><th>Mode</th><th>Difficulty</th><th>Outcome</th><th>Time</th><th>Hints / Wrong</th></tr></thead>
                  <tbody>
                    ${fenceRows.map(fr => `
                      <tr>
                        <td>${esc(new Date(fr.played_at).toLocaleDateString())}</td>
                        <td>${esc(fr.mode)}</td>
                        <td>${esc(fr.difficulty)} (${esc(fr.puzzle_id?.toUpperCase() || '')})</td>
                        <td>${esc(fr.outcome)}</td>
                        <td class="mono">${fr.elapsed_seconds != null ? `${Math.floor(fr.elapsed_seconds / 60)}:${String(fr.elapsed_seconds % 60).padStart(2, '0')}` : '—'}</td>
                        <td>${fr.hints_used ?? 0} hints / ${fr.incorrect_attempts ?? 0} wrong</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              ` : '<div class="alert">No Building a Fence matches recorded yet.</div>'}
            ` : '<div class="alert">Sign in to view recorded Building a Fence completion statistics.</div>'}
          </div>
        ` : profileTab === 'notifications' ? `
          <h2 style="margin-top:0;">Notification Preferences</h2>
          <p class="muted small">Product notifications use in-app alerts and optional browser push only. Email notifications are restricted to Supabase Auth verification and security.</p>
          <div class="toggle-row">
            <div><strong>In-app Room Invitations</strong><div class="small muted">Show room invites inside the NGame notification bell.</div></div>
            <button class="switch" type="button" role="switch" aria-checked="${profile?.notif_invites ?? true}" data-toggle-pref="notif_invites"><span class="switch-knob"></span></button>
          </div>
          <div class="toggle-row">
            <div><strong>Match &amp; Round Alerts</strong><div class="small muted">Show in-app toast alerts for turns, reveals, and host transfers.</div></div>
            <button class="switch" type="button" role="switch" aria-checked="${profile?.notif_matches ?? true}" data-toggle-pref="notif_matches"><span class="switch-knob"></span></button>
          </div>
          <div class="toggle-row" style="border-bottom:0;">
            <div>
              <strong>Browser Push Notifications</strong>
              <div class="small muted">Permission status: ${esc(pushStatus || 'unsupported')}</div>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" id="request-push-btn">Enable Browser Alerts</button>
          </div>
        ` : profileTab === 'preferences' ? `
          <h2 style="margin-top:0;">Accessibility &amp; Preferences</h2>
          <div class="toggle-row">
            <div><strong>Reduced Motion</strong><div class="small muted">Disable transitions and reveal layering animations.</div></div>
            <button class="switch" type="button" role="switch" aria-checked="${state.prefs.reducedMotion}" data-a11y="reducedMotion"><span class="switch-knob"></span></button>
          </div>
          <div class="toggle-row">
            <div><strong>High Contrast Borders</strong><div class="small muted">Strengthen panel and grid borders for clearer separation.</div></div>
            <button class="switch" type="button" role="switch" aria-checked="${state.prefs.highContrast}" data-a11y="highContrast"><span class="switch-knob"></span></button>
          </div>
          <div class="toggle-row" style="border-bottom:0;">
            <div>
              <strong>Preferred Answer Input Method</strong>
              <div class="small muted">Choose whether rounds open with Standard Keyboard or GlideWrite handwriting.</div>
            </div>
            <div class="segmented">
              <button type="button" class="seg-btn ${state.preferredInput !== 'glidewrite' ? 'active' : ''}" data-set-input-pref="keyboard">Keyboard</button>
              <button type="button" class="seg-btn ${state.preferredInput === 'glidewrite' ? 'active' : ''}" data-set-input-pref="glidewrite">GlideWrite</button>
            </div>
          </div>
          <div style="margin-top:16px;">
            <h3>Keyboard Navigation</h3>
            <p class="muted small">Use <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> to navigate controls, <kbd>Enter</kbd> to submit answers, and <kbd>Esc</kbd> to close modals.</p>
          </div>
        ` : `
          <h2 style="margin-top:0;">Privacy, MFA &amp; Account Management</h2>
          <p class="muted small">Your email address and private match history are never shared with other players.</p>
          ${!isGuest ? `
            <div class="panel" style="margin-bottom:16px;">
              <h3 style="margin-top:0;">Two-Factor Authentication (TOTP MFA)</h3>
              <p class="muted small">Required for administrative tools and recommended for account protection. Verified factors: ${mfaFactors.filter(f => f.status === 'verified').length}</p>
              <div class="controls-bar">
                <button class="btn btn-cyan btn-sm" type="button" id="mfa-enroll-btn">Set Up Authenticator App</button>
              </div>
              ${mfaSetup ? `
                <div style="margin-top:12px;">
                  <p class="small">Scan this QR code or enter secret <code class="mono">${esc(mfaSetup.secret)}</code> in your authenticator app, then verify:</p>
                  <img src="${esc(mfaSetup.qrCode)}" alt="TOTP MFA QR Code" style="width:160px;height:160px;background:#fff;padding:8px;border-radius:10px;display:block;margin:8px 0;" />
                  <form id="mfa-verify-form" class="answer-bar">
                    <input class="input" id="mfa-code" placeholder="6-digit code" maxlength="6" required />
                    <button class="btn btn-purple" type="submit">Verify MFA</button>
                  </form>
                </div>
              ` : ''}
            </div>
            <div class="controls-bar">
              <button class="btn btn-ghost" type="button" id="export-data-btn">Export My History (JSON)</button>
              <button class="btn btn-danger" type="button" id="delete-account-btn">Request Account Deletion</button>
            </div>
          ` : '<p class="muted small">Guest sessions store data only in your current browser tab.</p>'}
        `}
      </div>
    </section>
  `;

  container.querySelectorAll('[data-ptab]').forEach(b => b.addEventListener('click', () => handlers.onProfileTab(b.dataset.ptab)));
  container.querySelector('#profile-logout-btn')?.addEventListener('click', handlers.onLogout);
  container.querySelector('#guest-signin-btn')?.addEventListener('click', handlers.onGoWelcome);
  container.querySelector('#prof-go-rooms')?.addEventListener('click', handlers.onGoRooms);
  container.querySelector('#display-name-form')?.addEventListener('submit', e => {
    e.preventDefault();
    handlers.onSaveDisplayName(container.querySelector('#prof-display').value);
  });
  container.querySelector('#change-pw-form')?.addEventListener('submit', e => {
    e.preventDefault();
    handlers.onChangePassword(container.querySelector('#new-pw').value);
  });
  container.querySelectorAll('[data-toggle-pref]').forEach(sw => {
    sw.addEventListener('click', () => handlers.onToggleProfilePref(sw.dataset.togglePref));
  });
  container.querySelectorAll('[data-a11y]').forEach(sw => {
    sw.addEventListener('click', () => handlers.onToggleA11y(sw.dataset.a11y));
  });
  container.querySelectorAll('[data-set-input-pref]').forEach(btn => {
    btn.addEventListener('click', () => handlers.onChangePreferredInput?.(btn.dataset.setInputPref));
  });
  container.querySelector('#request-push-btn')?.addEventListener('click', handlers.onRequestPush);
  container.querySelector('#mfa-enroll-btn')?.addEventListener('click', handlers.onEnrollMfa);
  container.querySelector('#mfa-verify-form')?.addEventListener('submit', e => {
    e.preventDefault();
    handlers.onVerifyMfa(container.querySelector('#mfa-code').value);
  });
  container.querySelector('#export-data-btn')?.addEventListener('click', handlers.onExportData);
  container.querySelector('#delete-account-btn')?.addEventListener('click', handlers.onDeleteAccount);
}
