// Shared helpers for every page
(function () {
  const C = window.SS_CONFIG;
  window.sb = window.supabase.createClient(C.url, C.key);

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2).replace(/\.00$/, '');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Dates arrive as 'YYYY-MM-DD'; read them as calendar dates, not times
  const parts = d => { const [y, m, dd] = String(d).split('-').map(Number); return { y, m, d: dd, w: new Date(Date.UTC(y, m - 1, dd)).getUTCDay() }; };
  const fmtDate = d => { if (!d) return ''; const p = parts(d); return DAY[p.w] + ', ' + MON[p.m - 1] + ' ' + p.d; };
  const monthOf = d => MON[parts(d).m - 1];
  const dayOf = d => parts(d).d;
  const todayISO = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };

  const photoUrl = path => {
    if (!path) return '';
    if (/^(https?:)?\//.test(path)) return path;      // site image or full URL
    return sb.storage.from('item-photos').getPublicUrl(path).data.publicUrl;
  };

  window.SS = { esc, money, fmtDate, monthOf, dayOf, todayISO, photoUrl, MON };

  // Shrink a photo and strip hidden data (like GPS location) before upload
  SS.preparePhoto = async file => {
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) {
      try { img = await createImageBitmap(file); }
      catch (_) { throw new Error('That photo format can’t be opened here. Please use a JPG or PNG. (On iPhone: Settings → Camera → Formats → Most Compatible.)'); }
    }
    const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    if (img.close) img.close();
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) throw new Error('Could not prepare that photo. Please try another.');
    return blob;
  };

  // ---------- Sharing ----------
  // The sale's own share page (with its photo card) once it's been made, else the regular sale link
  SS.shareLink = async slug => {
    const plain = location.origin + '/sale/?s=' + encodeURIComponent(slug);
    try {
      const r = await fetch('/s/' + encodeURIComponent(slug) + '/card.json', { cache: 'no-store' });
      if (r.ok) return { url: location.origin + '/s/' + encodeURIComponent(slug) + '/', card: '/s/' + encodeURIComponent(slug) + '/card.jpg?t=' + Date.now(), ready: true };
    } catch (_) {}
    return { url: plain, card: '/img/share.jpg', ready: false };
  };
  SS.shareButtons = (url, title) => {
    const u = encodeURIComponent(url), msg = encodeURIComponent(title + ' ' + url);
    return `<div class="sharebtns">
      <a class="btn fb" href="https://www.facebook.com/sharer/sharer.php?u=${u}" target="_blank" rel="noopener">Share on Facebook</a>
      <button type="button" class="btn ghost" data-share-copy="${esc(url)}">Copy link</button>
      <a class="btn ghost" href="sms:?&body=${msg}">Text</a>
      <a class="btn ghost" href="mailto:?subject=${encodeURIComponent(title)}&body=${msg}">Email</a>
      ${navigator.share ? `<button type="button" class="btn ghost" data-share-native="${esc(url)}" data-share-title="${esc(title)}">More…</button>` : ''}
    </div>`;
  };
  document.addEventListener('click', async e => {
    const c = e.target.closest('[data-share-copy]');
    if (c) {
      try { await navigator.clipboard.writeText(c.dataset.shareCopy); c.textContent = 'Copied! ✓'; }
      catch (_) { window.prompt('Copy this link:', c.dataset.shareCopy); }
      setTimeout(() => { c.textContent = 'Copy link'; }, 2500);
      return;
    }
    const n = e.target.closest('[data-share-native]');
    if (n) { try { await navigator.share({ title: n.dataset.shareTitle, url: n.dataset.shareNative }); } catch (_) {} }
  });

  // Signed-in sellers see "My sales" in the header on every page
  SS.session = sb.auth.getSession().then(({ data }) => {
    const user = data && data.session ? data.session.user : null;
    if (user && !location.pathname.startsWith('/seller')) {
      const nav = document.querySelector('header.top .nav');
      if (nav) {
        let link = nav.querySelector('a[href="/seller"]');
        if (!link) { link = document.createElement('a'); link.href = '/seller'; link.className = 'btn ghost'; nav.appendChild(link); }
        link.textContent = 'My sales'; link.setAttribute('aria-label', 'My sales (signed in as ' + user.email + ')');
      }
    }
    return user;
  }).catch(() => null);
})();
