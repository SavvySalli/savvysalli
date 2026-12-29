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
