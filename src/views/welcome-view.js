import { icon, platformHeroArtworkSvg, mixMatchIconSvg } from '../icons.js';
import { esc } from '../escape.js';
import { getFeaturedPlayableGames } from '../games/registry.js';

export function renderWelcomeView(container, state, handlers) {
  const { mode, busy, notice, clientConfigured, signedIn, username, usernameLoading } = state;

  if (signedIn && !username) {
    container.innerHTML = `
      <section class="hero-stage" style="grid-template-columns: minmax(0, 620px); justify-content: center;">
        <div class="panel panel-cyan">
          <span class="eyebrow">One-Time Setup</span>
          <h1 class="hero-title" style="font-size: 34px; margin-top: 8px;">Choose Your Permanent Username</h1>
          <p class="hero-sub" style="margin-bottom: 18px;">
            Your username is permanent and identifies you inside rooms, match scoreboards, and invitations across NGame.
            Other players never see your email address.
          </p>
          ${usernameLoading ? '<p class="muted">Checking account profile…</p>' : `
            <form id="claim-username-form">
              <div class="field">
                <label class="field-label" for="claim-username-input">Permanent Username (3–24 characters)</label>
                <div class="input-wrap">
                  <span class="input-icon">@</span>
                  <input class="input" id="claim-username-input" required minlength="3" maxlength="24"
                    pattern="[A-Za-z0-9_-]{3,24}" placeholder="Letters, numbers, _ or -"
                    value="${esc(state.requestedUsername || '')}" />
                </div>
              </div>
              <button class="btn btn-cyan btn-full" type="submit" ${busy ? 'disabled' : ''}>
                ${busy ? 'Saving…' : 'Save Permanent Username'}
              </button>
            </form>
          `}
          ${notice ? `<div class="notice ${notice.includes('already') || notice.includes('Unable') ? 'error' : ''}">${esc(notice)}</div>` : ''}
        </div>
      </section>
    `;
    container.querySelector('#claim-username-form')?.addEventListener('submit', e => {
      e.preventDefault();
      handlers.onClaimUsername(container.querySelector('#claim-username-input').value.trim());
    });
    return;
  }

  const featured = getFeaturedPlayableGames();

  container.innerHTML = `
    <section class="hero-stage hero-platform">
      <div class="hero-left">
        <div class="hero-visual-stage">
          ${platformHeroArtworkSvg()}
        </div>

        <span class="eyebrow hero-eyebrow">YOUR NEXT CHALLENGE STARTS HERE</span>
        <h1 class="hero-title">
          Play. Learn. Compete.
          <span class="grad-text">Together.</span>
        </h1>
        <p class="hero-sub">
          NGame is an interactive gaming platform where you can challenge your mind, discover new games,
          compete with friends and enjoy exciting solo and multiplayer experiences — all in one place.
        </p>

        <div class="hero-cta-row">
          <button class="btn btn-cyan" id="explore-games-btn" type="button">
            ${icon('games')} Explore Games
          </button>
          <button class="btn btn-ghost" id="guest-play-btn" type="button">
            ${icon('play')} Play as Guest
          </button>
        </div>

        <div class="hero-feature-grid">
          <div class="hero-mini-card">
            <span class="feat-icon cyan">${icon('games')}</span>
            <div>
              <strong>Discover Games</strong>
              <div class="small muted">Growing collection of interactive challenges</div>
            </div>
          </div>
          <div class="hero-mini-card">
            <span class="feat-icon purple">${icon('rooms')}</span>
            <div>
              <strong>Play Together</strong>
              <div class="small muted">Solo practice or private multiplayer rooms</div>
            </div>
          </div>
          <div class="hero-mini-card">
            <span class="feat-icon magenta">${icon('trophy')}</span>
            <div>
              <strong>Track Progress</strong>
              <div class="small muted">Match history, scores and accessibility options</div>
            </div>
          </div>
        </div>

        ${featured.length ? `
          <div class="featured-preview-bar">
            <span class="small muted" style="font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Featured Now</span>
            <div class="featured-preview-chips">
              ${featured.map(g => `
                <button type="button" class="featured-game-pill" data-open-featured="${esc(g.id)}">
                  ${mixMatchIconSvg('icon-mm-mark')}
                  <span><strong>${esc(g.name)}</strong> <span class="muted small">· Solo &amp; Multiplayer</span></span>
                  ${icon('chevronRight')}
                </button>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>

      <div class="panel panel-purple auth-card">
        <div class="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button class="auth-tab ${mode === 'login' ? 'active' : ''}" type="button" data-auth-mode="login" role="tab" aria-selected="${mode === 'login'}">Log In</button>
          <button class="auth-tab ${mode === 'register' ? 'active' : ''}" type="button" data-auth-mode="register" role="tab" aria-selected="${mode === 'register'}">Register</button>
        </div>

        ${!clientConfigured ? '<div class="notice error">Authentication configuration missing. Check local Supabase environment variables.</div>' : ''}
        ${notice ? `<div class="notice ${/invalid|error|unable|check|required|expired/i.test(notice) ? 'error' : ''}">${esc(notice)}</div>` : ''}

        <form id="auth-form">
          ${mode === 'register' ? `
            <div class="field">
              <label class="field-label" for="auth-username">Choose Username</label>
              <div class="input-wrap">
                <span class="input-icon">@</span>
                <input class="input" id="auth-username" required minlength="3" maxlength="24"
                  pattern="[A-Za-z0-9_-]{3,24}" placeholder="Permanent player handle" autocomplete="username" />
              </div>
            </div>
          ` : ''}

          ${mode !== 'update' ? `
            <div class="field">
              <label class="field-label" for="auth-email">Email</label>
              <div class="input-wrap">
                <span class="input-icon">✉</span>
                <input class="input" id="auth-email" type="email" required placeholder="Enter your email" autocomplete="email" />
              </div>
            </div>
          ` : ''}

          ${mode !== 'reset' ? `
            <div class="field">
              <label class="field-label" for="auth-password">${mode === 'update' ? 'New Password' : 'Password'}</label>
              <div class="input-wrap">
                <span class="input-icon">${icon('lock')}</span>
                <input class="input has-right-btn" id="auth-password" type="password" required minlength="6"
                  placeholder="${mode === 'register' ? 'Create a password (min 6 chars)' : 'Enter your password'}"
                  autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" />
                <button class="input-right-btn" id="toggle-pw" type="button" aria-label="Show or hide password">${icon('eye')}</button>
              </div>
            </div>
          ` : ''}

          ${mode === 'login' ? `
            <div class="auth-links-row">
              <label class="small" style="display:flex;align-items:center;gap:8px;margin:0;cursor:pointer;">
                <input type="checkbox" id="remember-me" checked /> Keep session on this browser
              </label>
              <button class="link-btn" type="button" data-auth-mode="reset">Forgot password?</button>
            </div>
          ` : ''}

          <button class="btn ${mode === 'register' ? 'btn-purple' : 'btn-cyan'} btn-full" type="submit" ${!clientConfigured || busy ? 'disabled' : ''}>
            ${busy ? 'Please wait…' : mode === 'register' ? 'Create Account' : mode === 'reset' ? 'Send Reset Link' : mode === 'update' ? 'Update Password' : 'Log In'}
          </button>
        </form>

        ${mode === 'login' ? `
          <div class="divider-or">or continue with</div>
          <button class="btn btn-ghost btn-full" id="google-login-btn" type="button" ${!clientConfigured || busy ? 'disabled' : ''}>
            ${icon('globe')} Continue with Google
          </button>
          <div class="auth-links-row" style="margin-top: 12px; margin-bottom: 0;">
            <button class="link-btn" type="button" id="resend-verif-btn">Resend verification email</button>
            <span class="small muted">Need help? <button class="link-btn" type="button" id="open-help-link">Quick guide</button></span>
          </div>
        ` : `
          <div style="margin-top: 12px;">
            <button class="link-btn" type="button" data-auth-mode="login">Back to log in</button>
          </div>
        `}

        <p class="small muted" style="margin: 16px 0 0; text-align: center;">
          By using an account you agree to NGame’s
          <button class="link-btn" type="button" id="open-terms-btn">Terms</button> and
          <button class="link-btn" type="button" id="open-privacy-btn">Privacy Policy</button>.
        </p>
      </div>
    </section>
  `;

  container.querySelector('#guest-play-btn')?.addEventListener('click', handlers.onGuestSolo);
  container.querySelector('#explore-games-btn')?.addEventListener('click', handlers.onExploreGames);
  container.querySelectorAll('[data-open-featured]').forEach(btn => {
    btn.addEventListener('click', () => handlers.onOpenGame?.(btn.dataset.openFeatured));
  });
  container.querySelectorAll('[data-auth-mode]').forEach(btn => {
    btn.addEventListener('click', () => handlers.onChangeAuthMode(btn.dataset.authMode));
  });
  container.querySelector('#toggle-pw')?.addEventListener('click', () => {
    const pw = container.querySelector('#auth-password');
    if (pw) pw.type = pw.type === 'password' ? 'text' : 'password';
  });
  container.querySelector('#auth-form')?.addEventListener('submit', event => {
    event.preventDefault();
    handlers.onSubmitAuth({
      email: container.querySelector('#auth-email')?.value.trim() || '',
      password: container.querySelector('#auth-password')?.value || '',
      username: container.querySelector('#auth-username')?.value.trim() || ''
    });
  });
  container.querySelector('#google-login-btn')?.addEventListener('click', handlers.onGoogleSignIn);
  container.querySelector('#resend-verif-btn')?.addEventListener('click', () => {
    const email = container.querySelector('#auth-email')?.value.trim() || '';
    handlers.onResendVerification(email);
  });
  container.querySelector('#open-terms-btn')?.addEventListener('click', () => handlers.onOpenLegal('terms'));
  container.querySelector('#open-privacy-btn')?.addEventListener('click', () => handlers.onOpenLegal('privacy'));
  container.querySelector('#open-help-link')?.addEventListener('click', () => handlers.onOpenLegal('help'));
}
