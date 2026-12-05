/* المواعيد — Service Worker
   1) تخزين الصفحة للعمل دون اتصال.
   2) حفظ قائمة المنبهات وإظهار الإشعار في موعده حتى لو كانت الصفحة مجمّدة أو مغلقة (حسب دعم المتصفح).
   3) فتح التطبيق عند الضغط على الإشعار. */
const CACHE = 'appointments-shell-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
const ICON = './icons/icon-192.png';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});

/* ---------- تخزين بسيط داخل IndexedDB ---------- */
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('appointments-sw', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function kvGet(key) {
  const d = await db();
  return new Promise((resolve, reject) => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); });
}
async function kvSet(key, value) {
  const d = await db();
  return new Promise((resolve, reject) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, key); t.oncomplete = () => resolve(); t.onerror = () => reject(t.error); });
}

function alarmTitle(a) {
  return a.snoozable ? 'حان موعد: ' + a.title : (a.message || ('حان موعد: ' + a.title));
}
function alarmOptions(a) {
  const o = { body: a.snoozable ? 'اختر غفوة، أو أغلق الإشعار لإنهاء التنبيه' : '', icon: ICON, badge: ICON, tag: 'appointment-' + a.id, renotify: true, requireInteraction: true, vibrate: [300, 150, 300, 150, 600], lang: 'ar', dir: 'rtl', data: { id: a.id, name: a.title, snoozable: !!a.snoozable } };
  if (a.snoozable) {
    const max = (self.Notification && self.Notification.maxActions) || 2;
    o.actions = max >= 3 ? [{ action: 'stop', title: 'إغلاق المنبه' }, { action: 'snooze5', title: 'غفوة 5 دقائق' }, { action: 'snooze60', title: 'غفوة ساعة' }] : [{ action: 'snooze5', title: 'غفوة 5 دقائق' }, { action: 'snooze60', title: 'غفوة ساعة' }];
  }
  return o;
}

/* يجدولها المتصفح نفسه عند دعم Notification Triggers (لا تحتاج أن تكون الصفحة تعمل). */
async function scheduleTriggers(list) {
  if (typeof TimestampTrigger === 'undefined') return;
  try {
    const pending = await self.registration.getNotifications({ includeTriggered: false });
    pending.forEach(n => { if (n.showTrigger) n.close(); });
    const now = Date.now();
    for (const a of list) {
      if (a.targetMs <= now) continue;
      await self.registration.showNotification(alarmTitle(a), Object.assign(alarmOptions(a), { showTrigger: new TimestampTrigger(a.targetMs) }));
    }
  } catch (e) { /* غير مدعوم */ }
}

/* يُظهر إشعار كل موعد حلّ وقته ولم يُنبَّه عنه، إلا إذا كانت الصفحة ظاهرة (هي تتولى التنبيه). */
async function checkDue() {
  const list = (await kvGet('alarms')) || [];
  const fired = new Set((await kvGet('fired')) || []);
  const now = Date.now();
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (clientsList.some(c => c.visibilityState === 'visible')) return -1;
  let changed = false, shown = 0;
  for (const a of list) {
    const key = a.id + '|' + a.targetMs;
    if (a.targetMs <= now && !fired.has(key)) {
      fired.add(key); changed = true; shown++;
      await self.registration.showNotification(alarmTitle(a), alarmOptions(a));
    }
  }
  if (changed) await kvSet('fired', [...fired]);
  return shown;
}

/* أوامر الغفوة/الإنهاء المختارة من الإشعار؛ تقرؤها الصفحة وتطبّقها. */
async function pushCommand(cmd) {
  const d = await db();
  await new Promise((resolve, reject) => {
    const tx = d.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), q = st.get('commands');
    q.onsuccess = () => { const l = Array.isArray(q.result) ? q.result : []; l.push(cmd); st.put(l.slice(-50), 'commands'); };
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
}
async function notifyClients() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  all.forEach(c => { try { c.postMessage({ type: 'commands' }); } catch (e) {} });
  return all.length;
}
/* إن كانت الصفحة غير شغّالة: نسجّل موعد الغفوة هنا ليُعاد إشعاره (مؤشّر زمني/Push/المزامنة الدورية). */
async function rearm(data, targetMs) {
  const list = (await kvGet('alarms')) || [];
  const entry = list.find(x => x.id === data.id);
  if (entry) { entry.targetMs = targetMs; entry.snoozable = true; }
  else list.push({ id: data.id, title: data.name || '', targetMs, snoozable: true });
  await kvSet('alarms', list);
  await scheduleTriggers(list);
}

self.addEventListener('message', event => {
  const msg = event.data || {};
  if (msg.type === 'sync-alarms') {
    event.waitUntil((async () => {
      const list = Array.isArray(msg.alarms) ? msg.alarms : [];
      await kvSet('alarms', list);
      const keys = new Set(list.map(a => a.id + '|' + a.targetMs));
      const fired = ((await kvGet('fired')) || []).filter(k => keys.has(k));
      await kvSet('fired', fired);
      await scheduleTriggers(list);
      await checkDue();
    })());
  } else if (msg.type === 'fired') {
    event.waitUntil((async () => {
      const fired = new Set((await kvGet('fired')) || []);
      (msg.keys || []).forEach(k => fired.add(k));
      await kvSet('fired', [...fired]);
    })());
  } else if (msg.type === 'check') {
    event.waitUntil(checkDue());
  } else if (msg.type === 'close-notification') {
    event.waitUntil(self.registration.getNotifications({ tag: 'appointment-' + msg.id }).then(ns => ns.forEach(n => n.close())));
  }
});

/* مزامنة دورية في الخلفية (تطبيق Chrome المثبّت على أندرويد/سطح المكتب). */
self.addEventListener('periodicsync', event => {
  if (event.tag === 'check-alarms') event.waitUntil(checkDue());
});

/* Push من خادم PHP (اختياري): إشارة فارغة وقت الموعد توقظ هذا الملف فيُظهر الإشعار حتى لو أُغلقت الصفحة.
   يمكن أيضًا إرسال بيانات {title, body}. */
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let data = null;
    try { data = event.data ? event.data.json() : null; } catch (e) { data = null; }
    if (data && data.title) {
      await self.registration.showNotification(data.title, { body: data.body || '', icon: ICON, badge: ICON, tag: data.tag || 'appointment-push', renotify: true, requireInteraction: true, vibrate: [300, 150, 300], lang: 'ar', dir: 'rtl' });
      return;
    }
    const shown = await checkDue();
    if (shown === 0) { /* Chrome يشترط إظهار إشعار مع كل Push */
      await self.registration.showNotification('تنبيه المواعيد', { body: 'افتح التطبيق لمراجعة المواعيد', icon: ICON, badge: ICON, tag: 'appointment-push', lang: 'ar', dir: 'rtl' });
    }
  })());
});

self.addEventListener('notificationclick', event => {
  const n = event.notification, d = n.data || {};
  n.close();
  const ms = event.action === 'snooze5' ? 5 * 60000 : event.action === 'snooze60' ? 60 * 60000 : 0;
  if (ms && d.id) {
    event.waitUntil((async () => {
      const at = Date.now();
      await pushCommand({ type: 'snooze', id: d.id, ms, at });
      await rearm(d, at + ms);
      await notifyClients();
    })());
    return;
  }
  if (event.action === 'stop' && d.id) {
    event.waitUntil((async () => { await pushCommand({ type: 'stop', id: d.id, at: Date.now() }); await notifyClients(); })());
    return;
  }
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) { const c = all[0]; try { await c.focus(); } catch (e) {} try { c.postMessage({ type: 'notification-click', id: d.id }); } catch (e) {} return; }
    await self.clients.openWindow('./index.html');
  })());
});

/* إغلاق الإشعار (سحبه) دون اختيار غفوة = انتهاء تنبيه هذا الموعد. */
self.addEventListener('notificationclose', event => {
  const n = event.notification, d = n.data || {};
  if (!d.snoozable || !d.id) return;
  event.waitUntil((async () => {
    const still = await self.registration.getNotifications({ tag: n.tag });
    if (still.length) return;                       // استُبدل بإشعار أحدث، لا يعني إغلاقًا من المستخدم
    await pushCommand({ type: 'stop', id: d.id, at: Date.now() });
    await notifyClients();
  })());
});
