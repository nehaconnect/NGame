import { createClient } from '@supabase/supabase-js';
import { mountWaitingRoom } from './waiting-room.js';

const app = document.querySelector('#app');
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const client = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;
let mode = 'login';
let user = null;
let busy = false;
let notice = '';
let disposeRoom = () => {};
let username = null;
let usernameLoading = false;

async function loadUsername(account) {
  const { data, error } = await client.rpc('get_my_username');
  if (user?.id !== account.id) return;
  usernameLoading = false;
  username = !error && typeof data === 'string' ? data : null;
  if (error) notice = 'Unable to load your username. Please sign out and try again.';
  render();
}

function render() {
  disposeRoom();
  disposeRoom = () => {};
  const signedIn = !!user;
  app.innerHTML = `<div class="shell"><header class="topbar"><div class="brand"><span class="brand-mark">N</span>GAME <small>PLAY • LEARN • COMPETE</small></div>${signedIn ? '<button class="btn ghost" id="logout">Log out</button>' : ''}</header><main class="hero"><div><div class="eyebrow">A new kind of word room</div><h1>Play words.<br><span class="gradient-text">Light up</span> the room.</h1><p class="muted">NGame brings friends together for a new kind of word challenge.</p></div><div class="auth-card"><h2>${signedIn ? 'Welcome to NGame' : mode === 'register' ? 'Create account' : mode === 'reset' ? 'Reset password' : mode === 'update' ? 'Choose a new password' : 'Welcome back'}</h2><p class="muted small">${signedIn ? 'Your account is connected. Multiplayer is still under construction.' : 'Your account is secured by Supabase Auth.'}</p>${!client ? '<p class="notice">Account service is not configured. See the setup instructions.</p>' : ''}${notice ? '<p class="notice" id="notice"></p>' : ''}${signedIn ? '<p class="muted">Mix &amp; Match and multiplayer are coming soon.</p>' : `<form id="auth-form">${mode !== 'update' ? '<label for="email">Email</label><input id="email" type="email" autocomplete="email" required>' : ''}${mode !== 'reset' ? `<label for="password">Password</label><input id="password" type="password" minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required>` : ''}<div class="form-row"></div><button class="btn primary full" type="submit" ${!client || busy ? 'disabled' : ''}>${busy ? 'Please wait…' : mode === 'register' ? 'Create account' : mode === 'reset' ? 'Send reset link' : mode === 'update' ? 'Update password' : 'Log in'}</button></form><div class="form-row"><button class="link" id="switch">${mode === 'login' ? 'Create account' : 'Back to log in'}</button>${mode === 'login' ? '<button class="link" id="reset">Forgot password?</button>' : ''}</div>`}</div></main><footer class="footer">Made by <b>Niiir</b></footer></div>`;
  if (notice) document.querySelector('#notice').textContent = notice;
  if (!signedIn && mode === 'register') {
    const form = document.querySelector('#auth-form');
    const label = document.createElement('label');
    label.htmlFor = 'username'; label.textContent = 'Username (permanent)';
    const input = document.createElement('input');
    input.id = 'username'; input.required = true; input.minLength = 3; input.maxLength = 24;
    input.pattern = '[A-Za-z0-9_-]{3,24}'; input.autocomplete = 'username';
    form.prepend(label, input);
  }
  if (signedIn && !usernameLoading && !username) {
    const container = document.createElement('div');
    container.innerHTML = '<p>Choose your permanent username. It must be unique and contain 3–24 letters, numbers, underscores or hyphens.</p><form id="claim-name"><label for="claim-username">Username</label><input id="claim-username" required minlength="3" maxlength="24" pattern="[A-Za-z0-9_-]{3,24}"><button class="btn primary full" type="submit">Save username</button></form>';
    document.querySelector('.auth-card').append(container);
    const input = container.querySelector('#claim-username');
    if (typeof user.user_metadata?.requested_username === 'string') input.value = user.user_metadata.requested_username;
    container.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const accountId = user?.id;
      const button = event.currentTarget.querySelector('button');
      button.disabled = true;
      const { data, error } = await client.rpc('claim_username', { desired_username: input.value });
      if (user?.id !== accountId) return;
      if (error || data?.error || !data?.username) notice = data?.error === 'unavailable' ? 'That username is already taken. Choose another.' : 'Unable to save username. Please try again.';
      else { username = data.username; notice = 'Username saved.'; }
      render();
    });
  } else if (signedIn && username) {
    const greeting = document.createElement('p');
    greeting.textContent = `Playing as ${username}`;
    document.querySelector('.auth-card').append(greeting);
  }
  if (!signedIn && mode === 'login') {
    const resend = document.createElement('button');
    resend.className = 'link small'; resend.type = 'button'; resend.textContent = 'Resend verification email';
    document.querySelector('.auth-card').append(resend);
    resend.addEventListener('click', async () => {
      const email = document.querySelector('#email')?.value.trim();
      if (!email || !client || busy) { notice = 'Enter your email address first.'; render(); return; }
      busy = true; resend.disabled = true;
      try {
        const { error } = await client.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin } });
        notice = error ? 'Unable to request a verification email. Please try again later.' : 'If verification is needed, check your inbox and spam folder.';
      } catch { notice = 'Unable to request a verification email. Please try again later.'; }
      finally { busy = false; render(); }
    });
    const google = document.createElement('button');
    google.className = 'btn ghost full';
    google.type = 'button';
    google.textContent = 'Continue with Google';
    google.disabled = !client;
    document.querySelector('.auth-card').append(google);
    google.addEventListener('click', async () => {
      if (busy || !client) return;
      busy = true;
      google.disabled = true;
      try {
        const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } });
        if (error) { notice = 'Google sign-in is unavailable. Please try again.'; busy = false; render(); }
      } catch { notice = 'Google sign-in is unavailable. Please try again.'; busy = false; render(); }
    });
  }
  document.querySelector('#switch')?.addEventListener('click', () => { mode = mode === 'login' ? 'register' : 'login'; notice = ''; render(); });
  document.querySelector('#reset')?.addEventListener('click', () => { mode = 'reset'; notice = ''; render(); });
  document.querySelector('#logout')?.addEventListener('click', async () => { const { error } = await client.auth.signOut({ scope: 'local' }); user = null; notice = error ? 'Signed out locally; server sign-out could not be confirmed.' : 'You are signed out.'; render(); });
  document.querySelector('#auth-form')?.addEventListener('submit', submit);
  if (signedIn && username && client && import.meta.env.VITE_ENABLE_ROOM_PREVIEW === 'true') {
    const container = document.createElement('section');
    document.querySelector('.auth-card').append(container);
    disposeRoom = mountWaitingRoom(container, client, { enableMatches: import.meta.env.VITE_ENABLE_MATCH_PREVIEW === 'true', userId: user.id });
  }
}

async function submit(event) {
  event.preventDefault();
  if (busy || !client) return;
  const email = document.querySelector('#email')?.value.trim();
  const password = document.querySelector('#password')?.value;
  const requestedUsername = document.querySelector('#username')?.value;
  busy = true;
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true;
  button.textContent = 'Please wait…';
  try {
    let result;
    if (mode === 'register') result = await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin, data: { requested_username: requestedUsername } } });
    else if (mode === 'reset') result = await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
    else if (mode === 'update') result = await client.auth.updateUser({ password });
    else result = await client.auth.signInWithPassword({ email, password });
    if (result.error) notice = mode === 'login' && result.error.code === 'email_not_confirmed' ? 'Please confirm your email before signing in. Check your inbox and spam folder.' : mode === 'login' ? 'Unable to sign in. Check your details and try again.' : 'The request could not be completed. Please try again.';
    else if (mode === 'register') notice = 'If registration is available, check your email for a confirmation link.';
    else if (mode === 'reset') notice = 'If an account exists, a reset link will be sent to that email.';
    else if (mode === 'update') { notice = 'Password updated.'; mode = 'login'; }
    else notice = '';
  } catch { notice = 'Unable to reach the account service. Please try again.'; }
  finally { busy = false; render(); }
}

if (client) {
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' && user?.id === session?.user?.id) return;
    const previousId = user?.id;
    user = session?.user ?? null;
    if (event === 'PASSWORD_RECOVERY') mode = 'update';
    if (mode === 'update') user = null;
    if (user?.id !== previousId) {
      username = null;
      usernameLoading = !!user;
      if (user) { const account = user; setTimeout(() => loadUsername(account), 0); }
    }
    render();
  });
}
render();
