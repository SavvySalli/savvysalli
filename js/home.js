// Front page: load live sales and show them on the calendar
(async function () {
  // Welcome back: show a signed-in seller their own sales right away
  SS.session.then(async user => {
    if (!user) return;
    const { data } = await sb.from('sales').select('slug,title,pickup_date,status').eq('seller_id', user.id)
      .neq('status', 'closed').order('pickup_date');
    const mine = data || [];
    const label = { draft: 'Draft · hidden', live: 'Live · taking claims', paused: 'Paused', closed: 'Closed' };
    const strip = document.createElement('section');
    strip.className = 'wrap mine'; strip.setAttribute('aria-label', 'Your sales');
    strip.innerHTML = mine.length
      ? `<div class="minebox"><div class="minetxt"><p class="mineh">Welcome back! You’re hosting ${mine.length === 1 ? 'a yard sale' : mine.length + ' yard sales'}.</p>
          <ul>${mine.map(s => `<li><a href="/sale/?s=${encodeURIComponent(s.slug)}">${SS.esc(s.title)}</a> · ${SS.fmtDate(s.pickup_date)} · <span class="pill ${s.status}">${label[s.status] || s.status}</span></li>`).join('')}</ul></div>
          <a class="btn" href="/seller" style="flex:0 0 auto">Go to my dashboard</a></div>`
      : `<div class="minebox"><div class="minetxt"><p class="mineh">Welcome back! You’re signed in.</p><p class="small" style="margin:0">Ready to clear some space? Salli will help you set up your first sale.</p></div>
          <a class="btn terra" href="/seller" style="flex:0 0 auto">Start my sale</a></div>`;
    const mainEl = document.querySelector('main'); if (mainEl) mainEl.prepend(strip);
  });

  const { esc, fmtDate, monthOf, dayOf, todayISO, MON } = SS;
  const area = SS_CONFIG.area;
  const box = document.getElementById('sales');
  const monthsBox = document.getElementById('months');
  const areaLine = document.getElementById('areaLine');
  const zipIn = document.getElementById('zipIn');
  let sales = [], month = 'All', zip = '';

  const { data, error } = await sb.from('sales')
    .select('slug,title,town,zip,kind,shop_closes,pickup_date,pickup_window,give_pct,status,causes(name),items(count)')
    .in('status', ['live', 'paused'])
    .gte('pickup_date', todayISO())
    .order('pickup_date');
  if (error) { box.innerHTML = '<p class="error">Salli couldn’t load sales right now. Please refresh in a moment.</p>'; return; }
  sales = data || [];

  function render() {
    const full = zip.length === 5;
    const near = !full || area.includes(zip);
    areaLine.textContent = full ? (near ? 'Showing sales near ' + zip : 'No sales near ' + zip + ' yet') : 'Melrose & nearby towns';

    const months = ['All', ...MON.filter(m => sales.some(s => monthOf(s.pickup_date) === m))];
    monthsBox.innerHTML = months.map(m => `<button type="button" class="chip" data-m="${m}" aria-pressed="${m === month}" style="flex:0 0 auto">${m === 'All' ? 'All months' : m}</button>`).join('');

    const list = near ? sales.filter(s => month === 'All' || monthOf(s.pickup_date) === month) : [];
    if (!list.length) {
      box.innerHTML = `<div class="note" style="grid-column:1/-1;text-align:center;padding:32px;border-style:dashed">
        <h3 style="font-size:24px;margin-bottom:6px">${near ? 'No sales here yet' : 'No sales near ' + esc(zip) + ' yet'}</h3>
        <p class="muted" style="margin:0 0 16px">Be the first! Host a yard sale for a cause you love.</p>
        <a class="btn terra" href="/seller">Host a yard sale</a></div>`;
      return;
    }
    box.innerHTML = list.map(s => {
      const count = (s.items && s.items[0] && s.items[0].count) || 0;
      const virtual = s.kind === 'virtual';
      return `<article class="sale">
        <div class="hd" style="background:${virtual ? 'var(--sky)' : 'var(--mustard)'}">
          <div class="date"><small>${monthOf(s.pickup_date)}</small><b>${dayOf(s.pickup_date)}</b></div>
          <div><span class="badge ${virtual ? 'virtual' : 'driveway'}">${virtual ? 'Virtual · pickup window' : 'Driveway sale'}</span>${s.status === 'paused' ? ' <span class="badge paused">On a short break</span>' : ''}
          <div style="font-weight:700;font-size:15px;margin-top:4px">${esc(s.town)}, MA</div></div>
        </div>
        <div class="bd">
          <h3 style="font-size:22px">${esc(s.title)}</h3>
          <p class="muted small" style="margin:0">Shop through ${fmtDate(s.shop_closes)} · Pickup ${fmtDate(s.pickup_date)}, ${esc(s.pickup_window)}</p>
          <p class="small" style="margin:0"><strong>Supports:</strong> ${esc(s.causes ? s.causes.name : 'A local cause')} (${s.give_pct}%)</p>
          <div class="row" style="align-items:center;justify-content:space-between;margin-top:auto;padding-top:8px">
            <span style="flex:0 0 auto;font-weight:800;font-size:15px">${count} item${count === 1 ? '' : 's'}</span>
            <a class="btn" style="flex:0 0 auto" href="/sale/?s=${encodeURIComponent(s.slug)}">Shop this sale</a>
          </div>
        </div></article>`;
    }).join('');
  }

  monthsBox.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { month = b.dataset.m; render(); } });
  zipIn.addEventListener('input', () => { zipIn.value = zipIn.value.replace(/\D/g, '').slice(0, 5); zip = zipIn.value; render(); });
  document.getElementById('zipForm').addEventListener('submit', e => { e.preventDefault(); document.getElementById('calendar').scrollIntoView({ behavior: 'smooth' }); });
  render();
})();
