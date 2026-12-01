/* SirBrams PWA: registration, update prompt, install flow, offline awareness.
   Loaded with `defer` after sb.js (uses window.sbToast when it exists). */
(function () {
  'use strict';

  var script = document.currentScript;
  var LOGO = (script && script.getAttribute('data-logo')) || '';
  var SW_URL = (script && script.getAttribute('data-sw')) || '/sw.js';

  var DISMISS_KEY = 'sb-pwa-dismissed';   // timestamp of "Not now"
  var VISITS_KEY = 'sb-pwa-visits';       // page views, used to wait for some engagement
  var INSTALLED_KEY = 'sb-pwa-installed';
  var DISMISS_DAYS = 14;
  var MIN_VISITS = 2;                     // show the install card from the 2nd page view...
  var MIN_SECONDS = 20;                   // ...or after 20 seconds on the first one

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* Storage can throw (private mode, blocked cookies), so every access is guarded. */
  function get(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function set(key, val) { try { window.localStorage.setItem(key, val); } catch (e) { /* ignore */ } }

  function toast(message, type) {
    if (typeof window.sbToast === 'function') window.sbToast(message, type || 'success');
  }

  /* ------------------------------------------------------------ environment */
  var standalone = window.matchMedia('(display-mode: standalone)').matches ||
                   window.matchMedia('(display-mode: minimal-ui)').matches ||
                   window.navigator.standalone === true;
  if (standalone) document.documentElement.classList.add('is-pwa');

  var ua = window.navigator.userAgent || '';
  var isIOS = /iphone|ipad|ipod/i.test(ua) ||
              (/Macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1);   // iPadOS reports as a Mac
  var inAppBrowser = /FBAN|FBAV|Instagram|Line\/|Twitter|LinkedInApp|MicroMessenger/i.test(ua);

  /* ------------------------------------------------- 1. service worker + updates */
  var updateRequested = false;

  function showUpdateBar(worker) {
    if ($('.pwa-update')) return;
    var bar = document.createElement('div');
    bar.className = 'pwa-update';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>A new version of the site is ready.</span>' +
                    '<button type="button" class="pwa-go">Refresh</button>' +
                    '<button type="button" class="pwa-later" aria-label="Dismiss">Later</button>';
    document.body.appendChild(bar);
    $('.pwa-go', bar).addEventListener('click', function () {
      updateRequested = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
      bar.querySelector('span').textContent = 'Updating\u2026';
    });
    $('.pwa-later', bar).addEventListener('click', function () { bar.remove(); });
  }

  function registerWorker() {
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.register(SW_URL, { scope: '/', updateViaCache: 'none' }).then(function (reg) {
      // An update that finished installing before this page loaded
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg.waiting);

      reg.addEventListener('updatefound', function () {
        var worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', function () {
          // "installed" with an existing controller means: an update, not the first install
          if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(worker);
        });
      });

      // Look for a new version when the app comes back to the foreground, and hourly
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') reg.update().catch(function () {});
      });
      setInterval(function () { reg.update().catch(function () {}); }, 60 * 60 * 1000);
    }).catch(function (err) { console.error('Service worker registration failed:', err); });

    // Reload once the new worker takes over, but only if the visitor asked for it.
    // (The very first install also fires this event, and must not reload the page.)
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (updateRequested) window.location.reload();
    });
  }

  if (document.readyState === 'complete') registerWorker();
  else window.addEventListener('load', registerWorker);

  /* ------------------------------------------------------------ 2. install flow */
  var deferredPrompt = null;
  var card = null;

  function recentlyDismissed() {
    var t = parseInt(get(DISMISS_KEY) || '0', 10);
    return t && (Date.now() - t) < DISMISS_DAYS * 24 * 60 * 60 * 1000;
  }

  function closeCard(remember) {
    if (remember) set(DISMISS_KEY, String(Date.now()));
    if (!card) return;
    var el = card; card = null;
    el.classList.add('is-leaving');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
  }

  function buildCard(mode) {
    var el = document.createElement('section');
    el.className = 'pwa-card';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'pwaTitle');

    var body;
    if (mode === 'ios') {
      body = '<h2 id="pwaTitle">Add SirBrams to your home screen</h2>' +
             '<ol class="pwa-steps">' +
             '<li>Tap the <strong>Share</strong> button <i class="bi bi-box-arrow-up" aria-hidden="true"></i> in Safari</li>' +
             '<li>Choose <strong>Add to Home Screen</strong> <i class="bi bi-plus-square" aria-hidden="true"></i></li>' +
             '</ol>' +
             '<div class="pwa-actions"><button type="button" class="btn btn-solid btn-sm" data-pwa-close>Got it</button></div>';
    } else {
      body = '<h2 id="pwaTitle">Install Now</h2>' +
             '<button type="button" class="btn btn-solid btn-sm" data-pwa-accept><i class="bi bi-download" aria-hidden="true"></i> Install</button>' +
             '<button type="button" class="btn btn-outline btn-sm" data-pwa-close>Not now</button>' +
             '</div>';
    }

    el.innerHTML =
      '<div class="pwa-card-head">' +
      (LOGO ? '<img src="' + LOGO + '" alt="SirBrams Tech Solutions">' : '<span></span>') +
      '<button type="button" class="pwa-x" data-pwa-close aria-label="Close"><i class="bi bi-x-lg"></i></button>' +
      '</div>' + body;

    $$('[data-pwa-close]', el).forEach(function (b) { b.addEventListener('click', function () { closeCard(true); }); });
    var accept = $('[data-pwa-accept]', el);
    if (accept) accept.addEventListener('click', promptInstall);
    return el;
  }

  function showCard(mode) {
    if (card || standalone || get(INSTALLED_KEY)) return;
    card = buildCard(mode);
    document.body.appendChild(card);
  }

  function promptInstall() {
    if (!deferredPrompt) return;
    var p = deferredPrompt;
    deferredPrompt = null;
    closeCard(false);
    p.prompt();
    p.userChoice.then(function (choice) {
      if (choice.outcome !== 'accepted') set(DISMISS_KEY, String(Date.now()));
    }).catch(function () {});
    setInstallLinks(false);
  }

  // Any element with data-pwa-install (for example the footer link) becomes an install button
  function setInstallLinks(visible) {
    $$('[data-pwa-install]').forEach(function (el) { el.hidden = !visible; });
  }
  $$('[data-pwa-install]').forEach(function (el) {
    el.hidden = true;
    el.addEventListener('click', function (e) {
      e.preventDefault();
      if (deferredPrompt) promptInstall();
      else if (isIOS) showCard('ios');
    });
  });

  // Count page views for the engagement gate
  var visits = parseInt(get(VISITS_KEY) || '0', 10) + 1;
  set(VISITS_KEY, String(visits));

  function whenEngaged(fn) {
    if (visits >= MIN_VISITS) setTimeout(fn, 2500);
    else setTimeout(fn, MIN_SECONDS * 1000);
  }

  if (!standalone) {
    // Chrome, Edge, Samsung Internet and other Chromium browsers
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      setInstallLinks(true);
      if (!recentlyDismissed()) whenEngaged(function () { if (deferredPrompt) showCard('prompt'); });
    });

    // iPhone / iPad: no install event exists, so explain the Share menu instead
    if (isIOS && !inAppBrowser) {
      setInstallLinks(true);
      if (!recentlyDismissed()) whenEngaged(function () { showCard('ios'); });
    }
  }

  window.addEventListener('appinstalled', function () {
    set(INSTALLED_KEY, '1');
    deferredPrompt = null;
    closeCard(false);
    setInstallLinks(false);
    toast('SirBrams is installed. Find it on your home screen.', 'success');
  });

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && card) closeCard(true); });

  /* -------------------------------------------------------- 3. offline awareness */
  window.addEventListener('offline', function () {
    toast('You are offline. Saved pages are still available.', 'error');
  });
  window.addEventListener('online', function () {
    toast('Back online.', 'success');
  });

  // A form post cannot work offline, so say so instead of showing a browser error page
  document.addEventListener('submit', function (e) {
    if (!navigator.onLine && e.target && (e.target.method || '').toLowerCase() === 'post') {
      e.preventDefault();
      toast('You are offline. Please reconnect to send your message.', 'error');
    }
  }, true);
})();
