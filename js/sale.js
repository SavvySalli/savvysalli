// Sale page: browse items, claim them safely, see progress for the cause
(async function () {
  const { esc, money, fmtDate, photoUrl } = SS;
  const main = document.getElementById('main');
  const bagBtn = document.getElementById('bagBtn');
  const slug = decodeURIComponent((location.pathname.match(/\/sale\/([^/?#]+)/) || [])[1] || new URLSearchParams(location.search).get('s') || '');

  let sale = null, items = [], bag = [], cat = 'Everything', done = null, busy = false, err = '', pay = 'venmo';

  async function load() {
    const s = await sb.from('sales').select('id,slug,title,description,town,kind,shop_closes,pickup_date,pickup_window,give_pct,status,causes(name,venmo)').eq('slug', slug).maybeSingle();
    if (s.error || !s.data) { main.innerHTML = '<div class="wrap" style="padding-block:48px"><h1>Sale not found</h1><p class="muted">This sale may have ended. <a href="/">See all yard sales</a>.</p></div>'; return false; }
    sale = s.data;
    const it = await sb.from('items').select('id,title,brand,size,category,condition,description,price,photo_path,status').eq('sale_id', sale.id).not('status', 'in', '(pending,hidden)').order('sort').order('created_at');
    items = it.data || [];
    bag = bag.filter(id => items.some(i => i.id === id && i.status === 'available'));
    document.title = sale.title + ' · Savvy Salli';
    document.getElementById('footNote').textContent = 'Savvy Salli is independent and not affiliated with ' + (sale.causes ? sale.causes.name : 'the cause') + '.';
    return true;
  }

  const open = () => sale.status === 'live' && SS.todayISO() <= sale.shop_closes;

  function render() {
    const cause = sale.causes ? sale.causes.name : 'a local cause';
    const venmo = sale.causes && sale.causes.venmo;
    const cats = ['Everything', ...new Set(items.map(i => i.category).filter(Boolean))];
    const shown = items.filter(i => cat === 'Everything' || i.category === cat);
    const gone = items.filter(i => i.status === 'claimed' || i.status === 'sold');
    const total = items.reduce((t, i) => t + Number(i.price), 0);
    const raised = gone.reduce((t, i) => t + Number(i.price), 0) * sale.give_pct / 100;
    const possible = total * sale.give_pct / 100;
    const pct = possible ? Math.round(raised / possible * 100) : 0;
    const bagItems = items.filter(i => bag.includes(i.id));
    const bagTotal = bagItems.reduce((t, i) => t + Number(i.price), 0);
    bagBtn.textContent = bagItems.length ? `Bag · ${bagItems.length} · ${money(bagTotal)}` : 'Your bag';
    const virtual = sale.kind === 'virtual';

    main.innerHTML = `
    <section class="wrap saleTop">
      <div class="txt">
        <div class="row" style="gap:8px;margin-bottom:12px">
          <span class="badge ${virtual ? 'virtual' : 'driveway'}" style="flex:0 0 auto">${virtual ? 'Virtual · pickup window' : 'Driveway sale'}</span>
          <span class="badge cond" style="flex:0 0 auto">${esc(sale.town)}, MA</span>
          ${sale.status === 'paused' ? '<span class="badge paused" style="flex:0 0 auto">On a short break</span>' : open() ? '' : '<span class="badge" style="flex:0 0 auto;background:var(--ink);color:var(--paper)">Claims closed</span>'}
        </div>
        <h1 style="font-size:clamp(34px,4.6vw,50px);margin-bottom:10px">${esc(sale.title)}</h1>
        ${sale.description ? `<p class="muted" style="font-size:19px;max-width:620px;margin:0 0 16px">${esc(sale.description)}</p>` : ''}
        <div class="no-print" style="margin:0 0 14px">
          <button type="button" class="btn ghost" id="shopShare" style="flex:0 0 auto">📣 Share this sale</button>
          <div id="shopShareBox" style="display:none;margin-top:10px"></div>
        </div>
        <dl class="facts">
          <div><dt>Shop online</dt><dd>Through ${fmtDate(sale.shop_closes)}</dd></div>
          <div><dt>Pickup</dt><dd>${fmtDate(sale.pickup_date)} · ${esc(sale.pickup_window)}</dd></div>
          <div><dt>Where</dt><dd>${esc(sale.town)} · address sent after you claim</dd></div>
        </dl>
      </div>
      <aside class="raise" aria-label="Fundraising progress">
        <p style="margin:0;font-weight:800;font-size:14px;color:var(--mustard)">${sale.give_pct}% to ${esc(cause)}</p>
        <p style="margin:0;font:700 44px/1 Fredoka,sans-serif">${money(raised)}</p>
        <p style="margin:0;font-size:15px">raised so far, of ${money(possible)} possible</p>
        <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
        <p style="margin:6px 0 0;font-size:15px">${venmo ? `Pay by Venmo to <strong>${esc(venmo)}</strong>, or with cash at pickup.` : 'Pay with cash at pickup.'}</p>
      </aside>
    </section>

    <section class="wrap" style="padding-block:20px 0">
      <div id="cats" class="row" role="group" aria-label="Filter by category" style="gap:8px;margin-bottom:20px">
        ${cats.map(c => `<button type="button" class="chip" data-c="${esc(c)}" aria-pressed="${c === cat}" style="flex:0 0 auto">${esc(c)}</button>`).join('')}
      </div>
      <div class="grid">
        ${shown.map(i => {
          const on = bag.includes(i.id), avail = i.status === 'available';
          return `<article class="card${on ? ' on' : ''}">
            <div class="ph">${i.photo_path ? `<img src="${esc(photoUrl(i.photo_path))}" alt="${esc(i.title)}" loading="lazy">` : ''}
              ${i.condition ? `<span class="badge cond">${esc(i.condition)}</span>` : ''}
              ${avail ? '' : `<div class="gone">${i.status === 'sold' ? 'Sold' : 'Claimed'}</div>`}</div>
            <div class="body">
              <span class="cat">${esc([i.category, i.brand].filter(Boolean).join(' · '))}</span>
              <h3 style="font-size:19px;line-height:1.2">${esc(i.title)}</h3>
              ${i.description ? `<p class="small muted" style="margin:0">${esc(i.description)}</p>` : ''}
              <div class="meta"><span><strong style="font-size:19px">${money(i.price)}</strong> <span class="small muted">· ${esc(i.size || '')}</span></span>
              ${avail && open() ? `<button type="button" class="btn ${on ? '' : 'ghost'}" data-t="${i.id}" aria-pressed="${on}">${on ? 'In your bag ✓' : 'Claim it'}</button>` : ''}</div>
            </div></article>`;
        }).join('')}
      </div>
    </section>

    <section id="bag" class="bag"><div class="wrap" style="max-width:760px;padding-block:40px 48px">
      <h2 style="font-size:34px;margin-bottom:8px">Your bag</h2>
      ${done ? `
        <div class="note" style="border:2px dashed var(--sage)">
          <h3 style="font-size:22px;margin-bottom:8px">You’re all set, ${esc(done.name)}! Order ${esc(done.code)}</h3>
          <ol style="margin:0 0 14px;padding-left:20px">
            ${done.pay === 'cash' || !venmo ? `<li>Bring <strong>${money(done.total)}</strong> in cash to pickup. Exact change is a big help!</li>` : `<li>Venmo <strong>${money(done.total)}</strong> to <strong>${esc(venmo)}</strong> with the note “Savvy Salli ${esc(done.code)}”.</li>`}
            <li>Watch your email: the seller will send the pickup address before ${fmtDate(sale.pickup_date)}.</li>
            <li>Pick up ${fmtDate(sale.pickup_date)}, ${esc(sale.pickup_window)}. Bring your order number.</li>
          </ol>
          ${venmo && done.pay !== 'cash' ? `<a class="btn" href="https://venmo.com/u/${encodeURIComponent(venmo.replace(/^@/, ''))}" target="_blank" rel="noopener">Open Venmo</a>` : ''}
          <p class="small muted" style="margin:12px 0 0">We emailed you a receipt with a link to cancel if you change your mind before paying. Questions? Email ${esc(SS_CONFIG.shopEmail)}.</p>
        </div>`
      : !bagItems.length ? `<p class="muted" style="margin:0">${open() ? 'Nothing yet. Tap <strong>Claim it</strong> on anything you like, and Salli will hold it for you.' : (sale.status === 'paused' ? 'The seller is taking a short break, so claims are paused. Check back soon!' : 'This sale isn’t taking claims right now.')}</p>`
      : `
        <ul style="margin:12px 0 14px;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px">
          ${bagItems.map(i => `<li class="line">${i.photo_path ? `<img src="${esc(photoUrl(i.photo_path))}" alt="">` : ''}<span style="flex:1;font-weight:700">${esc(i.title)} <span class="muted" style="font-weight:400">· ${esc(i.size || '')}</span></span><strong>${money(i.price)}</strong></li>`).join('')}
        </ul>
        <p style="font-size:20px;margin:0 0 16px"><strong>Total: ${money(bagTotal)}</strong> · ${money(bagTotal * sale.give_pct / 100)} goes to ${esc(cause)}</p>
        ${err ? `<p class="error" role="alert">${esc(err)}</p>` : ''}
        <form id="claimForm">
          <div class="row">
            <div class="field"><label for="fn">First name</label><input id="fn" type="text" autocomplete="given-name" required></div>
            <div class="field"><label for="em">Email (for pickup details)</label><input id="em" type="email" autocomplete="email" required></div>
          </div>
          <fieldset class="pay" style="border:0;padding:0;margin:0 0 14px">
            <legend style="font-weight:800;margin-bottom:6px">How will you pay?</legend>
            ${venmo ? `<label class="payopt"><input type="radio" name="pay" value="venmo" ${pay === 'venmo' ? 'checked' : ''}> Venmo to ${esc(venmo)} now</label>` : ''}
            <label class="payopt"><input type="radio" name="pay" value="cash" ${pay === 'cash' || !venmo ? 'checked' : ''}> Cash at pickup</label>
          </fieldset>
          <button class="btn terra big" type="submit" ${busy ? 'disabled' : ''}>${busy ? 'Claiming…' : 'Claim my items'}</button>
          <p class="small muted" style="margin:10px 0 0">Your email is shared only with the seller, for pickup details. You can cancel a claim any time before you pay. <strong>All paid sales are final</strong>, since payments go straight to the cause.</p>
        </form>`}
    </div></section>`;
  }

  main.addEventListener('click', e => {
    const c = e.target.closest('[data-c]');
    if (c) { cat = c.dataset.c; render(); return; }
    const t = e.target.closest('[data-t]');
    if (t) { const id = t.dataset.t; bag = bag.includes(id) ? bag.filter(x => x !== id) : [...bag, id]; done = null; err = ''; render(); }
  });

  main.addEventListener('submit', async e => {
    if (e.target.id !== 'claimForm') return;
    e.preventDefault();
    const name = document.getElementById('fn').value.trim(), email = document.getElementById('em').value.trim();
    const picked = document.querySelector('input[name="pay"]:checked'); pay = picked ? picked.value : 'cash';
    busy = true; err = ''; render();
    document.getElementById('fn').value = name; document.getElementById('em').value = email;
    const { data, error } = await sb.rpc('claim_items', { p_sale: sale.id, p_items: bag, p_name: name, p_email: email, p_pay: pay });
    busy = false;
    if (error) {
      err = error.message || 'Something went wrong. Please try again.';
      await load(); render();
      const f = document.getElementById('fn'); if (f) { f.value = name; document.getElementById('em').value = email; }
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    done = { name, code: row.out_order_code, total: row.out_total, pay };
    bag = [];
    await load(); render();
    document.getElementById('bag').scrollIntoView({ behavior: 'smooth' });
  });

  // Refresh when the shopper comes back to the tab, so claimed items show up
  document.addEventListener('visibilitychange', async () => { if (!document.hidden && sale && !busy) { await load(); render(); } });

  if (await load()) render();
  document.addEventListener('click', async e => {
    if (e.target.id !== 'shopShare' || !sale) return;
    const link = await SS.shareLink(sale.slug);
    const title = sale.title + ' · a yard sale for ' + (sale.causes ? sale.causes.name : 'a local cause');
    if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title, url: link.url }); return; } catch (_) { return; } }
    const box = document.getElementById('shopShareBox');
    box.style.display = box.style.display === 'none' ? '' : 'none';
    box.innerHTML = SS.shareButtons(link.url, title);
  });
})();
