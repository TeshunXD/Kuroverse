// The account section in the profile drawer, the Log in button, and what's shown while data is being restored.

// view: '' (the start), 'signup', 'login', 'recover', 'change', 'others', 'delete', 'logout', or 'code' for a new
// recovery code, which stays until it is put away. `user` is kept when switching between the forms.
const acctUI = { view: '', user: '', error: '', work: false, code: '', made: '' };

const ACCT_ERRORS = {
  offline: 'You\'re offline. Try again when you\'re connected.',
  down: 'The server didn\'t answer. Your shows are still on this device. Try again in a moment.',
  unavailable: 'Accounts aren\'t available right now. Everything else works, and your shows stay on this device.',
  wrong: 'That username and password don\'t match an account.',
  taken: 'That username is taken. If it\'s yours, log in instead.',
  slow: 'Too many attempts. Wait 15 minutes, then try again. Browsers that are already logged in aren\'t affected.',
  full: 'No more accounts can be made today. Try again tomorrow. Your shows stay on this device.',
  busy: 'The server is busy. Wait a minute, then try again.',
  changed: 'Another device was saving at the same moment, so nothing was changed. Try again.',
  no_session: 'You\'re no longer logged in on this browser. Reload the page, then log in again.',
  damaged: 'Your account\'s data can\'t be read, so nothing was changed.',
  unsupported: 'This browser is too old for accounts. Update it, or use a backup instead.',
  room: 'This browser is out of storage space, so your shows couldn\'t be saved here. They\'re safe in your account.',
  code: 'That isn\'t a recovery code. Check for a missing or mistyped character.',
  big: 'There\'s more history here than an account can hold.',
  unsent: 'Your latest changes haven\'t reached your account yet, so removing them here could lose them. Check your connection and try again, or keep the shows on this device.'
};
// The same answers mean something else in some forms.
const acctProblem = kind => ({
  recover: { wrong: 'That username and recovery code don\'t match an account.' }, change: { wrong: 'That isn\'t your current password.' },
  others: { wrong: 'That isn\'t your password.' }, delete: { wrong: 'That isn\'t your password.' },
  signup: { down: 'The server didn\'t answer. Your shows are still on this device. Try again, and if the username is then taken, log in with it.' }
})[acctUI.view]?.[kind] || ACCT_ERRORS[kind] || ACCT_ERRORS.down;

const ACCT_FORMS = {
  signup: { title: 'Create an account', fields: ['user', 'new'], go: 'Create account', busy: 'Creating your account…',
    text: () => (Sync.isOn() ? 'Everything you sync now goes into the account. Devices using your sync code keep working.' : 'Everything already on this device goes into the account.') },
  login: { title: 'Log in', fields: ['user', 'now'], go: 'Log in', busy: 'Logging in…', text: () => (Object.keys(Store.statuses).length ? 'Shows on this device are added to your account. Nothing is lost.' : '') },
  recover: { title: 'Set a new password', fields: ['user', 'code', 'new'], go: 'Set new password', busy: 'Setting your new password…', text: () => 'Use the recovery code you got when you made the account. Your other devices are logged out.' },
  change: { title: 'Change password', fields: ['now', 'new'], go: 'Change password', busy: 'Changing your password…', text: () => 'Your other devices are logged out, and you get a new recovery code.' },
  others: { title: 'Log out all other devices', fields: ['now'], go: 'Log out other devices', busy: 'Logging them out…', text: () => 'You stay logged in here. Shows already on the others stay there. A sync code from before stops working, and you get a new recovery code.' },
  delete: { title: 'Delete your account', fields: ['now'], go: 'Delete account', busy: 'Deleting…', text: () => 'Your account and everything stored in it is deleted for good, and all devices are logged out. The shows on this device stay here.' }
};

function acctFieldHTML(f, view, off) {
  const { user, error } = acctUI, bad = error ? ' aria-describedby="acctErr"' : '';
  const plain = 'autocapitalize="none" autocorrect="off" spellcheck="false"';
  if (f === 'user') return `<label for="acctUser">Username</label>
    <span class="input-ic">${icon('person')}<input id="acctUser" name="username" type="text" value="${esc(user)}" autocomplete="username" ${plain} maxlength="20" required${bad}${off}></span>
    ${view === 'signup' ? '<p class="muted small">3 to 20 letters, numbers, - or _.</p>' : ''}`;
  if (f === 'code') return `<label for="acctCode">Recovery code</label>
    <span class="input-ic">${icon('key')}<input id="acctCode" type="text" autocomplete="off" ${plain} maxlength="80" required${bad}${off}></span>`;
  const isNew = f === 'new';
  return `<label for="acct${isNew ? 'New' : 'Now'}">${isNew ? (view === 'signup' ? 'Password' : 'New password') : view === 'change' ? 'Current password' : 'Password'}</label>
    <span class="input-ic acct-pw">${icon('lock')}<input id="acct${isNew ? 'New' : 'Now'}" name="${isNew ? 'new-password' : 'password'}" type="password" autocomplete="${isNew ? 'new' : 'current'}-password" ${plain} maxlength="200" required${bad}${off}>
      <button type="button" class="acct-eye" data-acct="show" aria-label="Show password" aria-pressed="false">${icon('visibility')}</button></span>
    ${isNew ? `<p class="muted small">At least ${Account.MIN} characters. A few random words work well.</p>` : ''}`;
}

function acctStatusHTML() {
  const s = Account.status();
  if (s.work === 'busy') return `${icon('sync')}<span>Restoring your shows…</span>`;
  if (s.work === 'failed') return `${icon('cloud_off')}<span>${esc(ACCT_ERRORS[s.why] || ACCT_ERRORS.down)}</span>`;
  return syncStatusHTML();
}

function drawAccount(focus) {
  const box = document.getElementById('acctSec');
  if (!box) return;
  const { view, error, work, code } = acctUI, s = Account.status(), off = work ? ' disabled' : '';
  const btn = (act, ic, label, cls = 'btn-line') => `<button type="button" class="btn ${cls} full" data-acct="${act}"${off}>${icon(ic)}<span>${label}</span></button>`;
  const err = `<div id="acctErr">${syncErrorHTML(error)}</div>`, form = ACCT_FORMS[view];
  let html = '<h3 id="acctHead">Account</h3>';
  if (view === 'code') {
    html += `<div class="backup-box">
        <h4 tabindex="-1">${acctUI.made}</h4>
        <p>This is your recovery code. Save it now, because it isn't shown again.</p>
        <p class="sync-code">${Account.pretty(code).split('-').map(g => `<span>${g}</span>`).join('')}</p>
        ${btn('copycode', 'content_copy', 'Copy code', 'btn-accent')}${btn('savecode', 'download', 'Download as a file')}
        <p class="backup-warn">If you forget your password, only this code gets you back in. We don't have your email, so without both, nobody can recover the account.</p>
        ${btn('done', 'check', 'I\'ve saved it')}
      </div>`;
  } else if (form) {
    const text = form.text();
    html += `<form class="backup-box acct-form" id="acctForm" novalidate>
        <h4 tabindex="-1">${form.title}</h4>
        ${text ? `<p>${text}</p>` : ''}
        ${form.fields.includes('user') ? '' : `<input type="text" name="username" autocomplete="username" value="${esc(Account.name())}" hidden>`}
        ${form.fields.map(f => acctFieldHTML(f, view, off)).join('')}
        ${err}
        <button class="btn btn-accent full" type="submit"${off}>${icon(view === 'delete' ? 'delete' : 'arrow_forward')}<span>${work ? form.busy : form.go}</span></button>
        ${view === 'login' ? btn('recover', 'key', 'Forgot your password?') : ''}
        ${view === 'login' ? btn('signup', 'person_add', 'Create an account') : view === 'signup' ? btn('login', 'login', 'I have an account') : ''}
        <button type="button" class="btn btn-ghost full" data-acct="cancel"${off}>Cancel</button>
      </form>`;
  } else if (view === 'logout') {
    const n = Object.keys(Store.statuses).length;
    html += `<div class="backup-box">
        <h4 tabindex="-1">Log out of ${esc(Account.name())}?</h4>
        <p>Your account keeps your shows and history either way.</p>
        ${btn('keep', 'bookmark', n ? `Log out, keep ${count(n, 'show')} here` : 'Log out', 'btn-accent')}
        ${n || Object.keys(Store.progress).length ? `${btn('remove', 'delete', 'Log out, remove them from this device', 'btn-line danger')}<p class="muted small">Choose this on a shared computer. Your search history and settings stay; clear the searches under Data.</p>` : ''}
        ${err}
        <button type="button" class="btn btn-ghost full" data-acct="cancel"${off}>Cancel</button>
      </div>`;
  } else if (s.on) {
    html += `<p class="acct-name">Logged in as <b>${esc(Account.name())}</b></p>
      <p class="sync-status" id="acctStatus"></p>
      ${s.stale ? `<p class="backup-warn sync-gone">This browser's login has ended. Your shows still sync, but log in again so that they come back if the browser clears its storage.</p>${btn('login', 'login', 'Log in again', 'btn-accent')}` : ''}
      <p class="muted small">You stay logged in here, and your shows are the same on every device you log in on. Settings stay on each device.</p>
      ${btn('sync', 'sync', s.work ? 'Try again now' : 'Sync now')}
      ${btn('change', 'password', 'Change password')}${btn('others', 'devices', 'Log out all other devices')}${btn('logout', 'logout', 'Log out')}${btn('delete', 'delete', 'Delete account', 'btn-line danger')}${err}`;
  } else if (s.available === false) html += `<p class="muted small">${ACCT_ERRORS.unavailable}</p>`;
  else {
    html += `${s.ended ? '<p class="backup-warn sync-gone" role="status">You were logged out from another device: the password changed, or the account was deleted. Your shows are still here. Log in to continue.</p>' : ''}
      <p class="muted small">Log in once and this browser keeps your shows, statuses and history, even if it clears its storage. They're also on every other device you log in on.</p>
      ${btn('signup', 'person_add', 'Create an account', 'btn-accent')}${btn('login', 'login', 'Log in')}`;
  }
  box.innerHTML = html;
  box.dataset.on = s.on;
  drawAccountStatus();
  if (focus) { (box.querySelector(focus) || box.querySelector('button'))?.focus({ preventScroll: true }); box.scrollIntoView({ block: 'nearest' }); }
}

function drawAccountStatus() {
  const el = document.getElementById('acctStatus');
  if (!el) return;
  const html = acctStatusHTML();
  if (el._html !== html) { el._html = html; el.innerHTML = html; }
  el.classList.toggle('bad', !!Sync.status().err || Account.status().work === 'failed');
}

function setAcctUI(change, focus) {
  Object.assign(acctUI, { error: '', work: false }, change);
  drawAccount(document.querySelector('#profileSheet.open') ? focus : undefined);
}

const acctFocus = view => (!view ? '[data-acct]' : ACCT_FORMS[view]?.fields.includes('user') ? '#acctUser' : ACCT_FORMS[view] ? '#acctNow' : 'h4');

function openAccount(view = '') {
  if (!acctUI.work && acctUI.view !== 'code') Object.assign(acctUI, { view, error: '' });
  const v = acctUI.view;
  openProfile(`#acctSec ${acctFocus(v)}`);
}

async function acctAction(act) {
  if (act === 'show') {
    const b = document.activeElement.closest?.('.acct-eye') || document.querySelector('.acct-eye'), input = b.parentElement.querySelector('input'), show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', show);
    b.innerHTML = icon(show ? 'visibility_off' : 'visibility');
    return;
  }
  if (acctUI.work) return;
  if (ACCT_FORMS[act] || act === 'logout') { acctUI.user = document.getElementById('acctUser')?.value || acctUI.user; setAcctUI({ view: act }, acctFocus(act)); return; }
  if (act === 'cancel') { const v = acctUI.view; setAcctUI({ view: '' }, `[data-acct="${v === 'recover' ? 'login' : v}"]`); return; }
  if (act === 'done') { setAcctUI({ view: '', code: '' }, '[data-acct]'); return; }
  if (act === 'copycode') {
    try { await navigator.clipboard.writeText(Account.pretty(acctUI.code)); toast('Recovery code copied'); }
    catch { toast('Couldn\'t copy. Select the code and copy it yourself.'); }
    return;
  }
  if (act === 'savecode') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`Kuroverse recovery code\n\nSite: ${location.origin}\nUsername: ${Account.name()}\nRecovery code: ${Account.pretty(acctUI.code)}\n\nUse it under Log in > Forgot your password? Keep it private: it opens your account.\n`], { type: 'text/plain' }));
    a.download = `kuroverse-recovery-${Account.name()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return;
  }
  if (act === 'sync') { if (Account.status().work) Account.retry(); else Sync.run(); return; }
  if (act !== 'keep' && act !== 'remove') return;
  setAcctUI({ work: true });
  document.querySelector('#profileSheet .drawer-close').focus();
  try {
    await Account.logout(act === 'remove');
    setAcctUI({ view: '', user: '' }, '[data-acct]');
    drawImport();
    drawSync();
    toast('Logged out');
  } catch (err) {
    if (!err.kind) console.error(err);
    setAcctUI({ error: acctProblem(err.kind) }, '[data-acct="keep"]');
  }
}

async function submitAccount(formEl) {
  const { view } = acctUI, value = id => formEl.querySelector('#' + id)?.value || '';
  const user = value('acctUser').trim(), now = value('acctNow'), next = value('acctNew'), code = value('acctCode'), { fields } = ACCT_FORMS[view];
  if (acctUI.work) return;
  if (user) acctUI.user = user;
  // Say what's wrong without losing what was typed.
  const stop = (text, id) => { acctUI.error = text; formEl.querySelector('#acctErr').innerHTML = syncErrorHTML(text); formEl.querySelector('#' + id).focus(); };
  if (fields.includes('user') && !Account.userOk(user)) return stop(user ? 'Usernames have 3 to 20 letters, numbers, - or _.' : 'Enter a username.', 'acctUser');
  if (fields.includes('code') && !code) return stop('Enter your recovery code.', 'acctCode');
  if (fields.includes('now') && !now) return stop('Enter your password.', 'acctNow');
  if (fields.includes('new')) {
    if (next.length < Account.MIN) return stop(`Use at least ${Account.MIN} characters for the password.`, 'acctNew');
    if (next.toLowerCase() === (user || Account.name()).toLowerCase()) return stop('The password can\'t be the same as the username.', 'acctNew');
  }

  acctUI.work = true;
  acctUI.error = '';
  formEl.querySelector('#acctErr').innerHTML = '';
  formEl.querySelectorAll('input, button').forEach(el => { el.disabled = true; });
  formEl.querySelector('[type="submit"] span:last-child').textContent = ACCT_FORMS[view].busy;
  document.querySelector('#profileSheet .drawer-close').focus();
  try {
    if (view === 'login') {
      await Account.login(user, now);
      setAcctUI({ view: '' }, '[data-acct]');
      if (!Account.status().work) toast(`Logged in as ${Account.name()}`);
    } else if (view === 'delete') {
      await Account.erase(now);
      setAcctUI({ view: '', user: '' }, '[data-acct]');
      toast('Account deleted');
    } else {
      const got = view === 'signup' ? await Account.signup(user, next) : view === 'recover' ? await Account.recover(user, code, next) : await Account.change(now, next);
      setAcctUI({ view: 'code', code: got, made: { signup: 'Your account is ready', others: 'Other devices are logged out' }[view] || 'Your password is changed' }, 'h4');
    }
    drawImport();
    drawSync();
    Track.sync();
  } catch (err) {
    if (!err.kind) console.error(err);
    acctUI.work = false;
    formEl.querySelectorAll('input, button').forEach(el => { el.disabled = false; });
    formEl.querySelector('[type="submit"] span:last-child').textContent = ACCT_FORMS[view].go;
    if (formEl.isConnected) stop(acctProblem(err.kind), fields.includes('now') ? 'acctNow' : err.kind === 'taken' ? 'acctUser' : fields.includes('code') ? 'acctCode' : 'acctNew');
  }
}

/* ---------- header, and restoring ---------- */
function drawTop() {
  const s = Account.status(), me = document.getElementById('meIcon'), bar = document.getElementById('restoreBar');
  document.getElementById('topLogin').hidden = s.on || !!s.work;
  me.className = s.on ? 'me-letter' : 'material-symbols-rounded';
  me.textContent = s.on ? Account.name()[0].toUpperCase() : 'person';
  me.parentElement.title = s.on ? `Profile and settings, logged in as ${Account.name()}` : 'Profile and settings';
  bar.hidden = !s.work;
  document.body.classList.toggle('restoring', !!s.work);
  const html = s.work === 'busy' ? `${icon('sync')}<span>Restoring your shows…</span>`
    : s.work ? `${icon('cloud_off')}<span>${s.why === 'room' || s.why === 'damaged' ? ACCT_ERRORS[s.why] : `Your shows are safe in your account, but ${s.why === 'offline' ? 'you\'re offline' : 'the server isn\'t answering'}. We'll keep trying.`}</span><button class="btn btn-line sm" data-acct="retry">Try now</button>` : '';
  if (bar._html !== html) { bar._html = html; bar.innerHTML = html; }
}

const restoringHTML = () => emptyHTML('cloud_sync', Account.status().work === 'busy' ? 'Restoring your shows' : 'Your shows aren\'t here yet',
  Account.status().work === 'busy' ? 'This browser cleared its storage, so they\'re coming from your account.' : 'They\'re safe in your account and appear here as soon as it can be reached.');

const acctAskHTML = () => `<section class="push-ask acct-ask" aria-labelledby="acctAskHead">
    ${icon('person_add')}
    <div><h2 id="acctAskHead">Keep these shows for good</h2><p>${Sync.isOn() ? 'Turn your sync into an account, and logging in once is all any device needs.' : 'Right now they\'re only in this browser, which can clear them. Create an account and they always come back.'}</p></div>
    <span><button class="btn btn-accent sm" data-acct="ask">Create account</button><button class="btn btn-ghost sm" data-acct="no">Not now</button></span>
  </section>`;
const wantsAccount = () => !Account.isOn() && !Account.status().work && Account.status().available !== false && !Account.asked() && Object.keys(Store.statuses).length > 0;

document.addEventListener('click', e => {
  const b = e.target.closest('[data-acct]');
  if (!b) return;
  const act = b.dataset.acct;
  if (b.closest('#profileBody')) { acctAction(act); return; }
  if (act === 'open') openAccount('login');
  if (act === 'ask') openAccount('signup');
  if (act === 'retry') Account.retry();
  if (act === 'no') { Account.setAsked(true); document.getElementById('app').focus({ preventScroll: true }); }
});

let acctWas = '';
document.addEventListener('account', () => {
  drawTop();
  const box = document.getElementById('acctSec'), s = Account.status();
  if (box && !acctUI.work) {
    // Logged in or out in another tab: the open form may no longer make sense.
    if (box.dataset.on !== String(s.on)) { if (acctUI.view !== 'code') acctUI.view = ''; drawAccount(); drawSync(); } else if (!acctUI.view) drawAccount(); else drawAccountStatus();
  }
  // The library says where shows are kept, asks about an account, and has to know when restoring is over.
  const is = [s.on, s.work, Account.asked()].join();
  if (is !== acctWas && acctWas) { pageStale = pageStale || router.path.startsWith('/library'); refreshPage(); }
  acctWas = is;
});
document.addEventListener('sync', drawAccountStatus);

// Hold the first page until restoring is done, so nobody sees an empty library first. Not for longer than 8 seconds.
function beginAccount() {
  const work = Account.begin();
  acctWas = [Account.isOn(), Account.status().work, Account.asked()].join();
  drawTop();
  if (!work) return null;
  document.getElementById('app').innerHTML = `<div class="wrap restore-page">${restoringHTML()}</div>`;
  return Promise.race([work, new Promise(r => setTimeout(r, 8000))]);
}
