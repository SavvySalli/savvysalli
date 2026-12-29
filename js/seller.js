// Seller tools: sign in by email link, create and manage sales, items and claims
(function () {
  const { esc, money, fmtDate, photoUrl } = SS;
  const main = document.getElementById('main');
  const acct = document.getElementById('acct');
  const S = { user: null, sales: [], causes: [], sale: null, items: [], claims: [], tab: 'items', msg: '', err: '', armed: null, adding: false, editing: false, up: {}, editItem: null, stack: null, founder: false, shareOpen: false };

  const STATUS = {
    draft: ['Draft · hidden', 'Only you can see it while you set it up.'],
    live: ['Live · taking claims', 'On the calendar, and anyone can claim items.'],
    paused: ['Paused · on a short break', 'The sale page stays up, but nobody can claim until you switch back to Live.'],
    closed: ['Closed · all done', 'The sale is over. The cause gets its summary email.']
  };
  // Plans (nothing is charged yet: payments aren't switched on)
  const PLANS = {
    free: { name: 'Free', limit: 25, price: 'Free' },
    plus: { name: 'Plus', limit: 100, price: '$14.99' },
    pro: { name: 'Whole house', limit: 300, price: '$29.99' },
    host: { name: 'Nonprofit-hosted', limit: null, price: 'Paid by the nonprofit' }
  };
  const planOf = sale => PLANS[sale && sale.plan] || PLANS.free;
  const say = (msg, err) => { S.msg = msg || ''; S.err = err || ''; };
  const slugify = t => (t || 'sale').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + Math.random().toString(36).slice(2, 6);
  const banner = () => (S.err ? `<p class="error" role="alert">${esc(S.err)}</p>` : '') + (S.msg ? `<p class="ok" role="status">${esc(S.msg)}</p>` : '');

  // ---------- sign in ----------
  function renderLogin(sent) {
    acct.innerHTML = '<a href="/">← Yard sales</a>';
    main.innerHTML = `<div style="max-width:460px;margin:20px auto">
      <div class="note" style="padding:32px;border-radius:24px">
        <h1 style="font-size:32px;margin-bottom:6px">Log in to your sales</h1>
        <p class="muted" style="margin:0 0 20px">No password needed. Salli emails you a sign-in code and link.</p>
        ${banner()}
        ${sent ? `<p class="ok" style="margin-bottom:14px">Check your email for a message from Savvy Salli sent to <strong>${esc(sent)}</strong>.</p>
        <form id="codeForm">
          <div class="field"><label for="code">Type the code from the email</label>
            <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="10" required placeholder="123456" style="font-size:24px;letter-spacing:6px;text-align:center"></div>
          <button class="btn big" style="width:100%" type="submit">Log in</button>
        </form>
        <p class="small muted" style="margin:14px 0 0">Or tap the link in the email. The code works in any browser or app, even if the link opens somewhere else.</p>
        <p class="small" style="margin:10px 0 0"><button type="button" class="linkbtn" id="otherEmail">Use a different email</button></p>` : `
        <form id="loginForm">
          <div class="field"><label for="em">Email</label><input id="em" type="email" autocomplete="email" required></div>
          <button class="btn big" style="width:100%" type="submit">Email me a sign-in link</button>
        </form>`}
        <p class="small muted" style="margin:18px 0 0">New here? Use the same form to create your account.</p>
      </div></div>`;
  }

  main.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'loginForm') {
      const email = f.querySelector('#em').value.trim();
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Sending…';
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + '/seller' } });
      if (error) { say('', /rate|seconds/i.test(error.message) ? 'Salli just sent you an email. Please wait a minute before asking for another.' : error.message); renderLogin(false); }
      else { say(''); S.loginEmail = email; renderLogin(email); setTimeout(() => { const c = document.getElementById('code'); if (c) c.focus(); }, 50); }
    }
    if (f.id === 'codeForm') {
      const token = f.querySelector('#code').value.replace(/\D/g, '');
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Checking…';
      const { error } = await sb.auth.verifyOtp({ email: S.loginEmail, token, type: 'email' });
      if (error) { say('', 'That code didn’t work. It may have expired, so check for the newest email, or ask for a new one.'); renderLogin(S.loginEmail); }
      // on success, the sign-in listener opens the dashboard
    }
    if (f.id === 'saleForm') await saveSale(f);
    if (f.id === 'itemForm') await saveItem(f);
  });

  // ---------- data ----------
  async function loadSales() {
    const [s, c, fl] = await Promise.all([
      sb.from('sales').select('*').eq('seller_id', S.user.id).order('pickup_date', { ascending: false }),
      sb.from('causes').select('id,name,venmo').order('name'),
      sb.from('seller_flags').select('founder').eq('user_id', S.user.id).maybeSingle()
    ]);
    S.sales = s.data || []; S.causes = c.data || []; S.founder = !!(fl.data && fl.data.founder);
    if (S.sale) S.sale = S.sales.find(x => x.id === S.sale.id) || null;
    if (!S.sale && S.sales.length) S.sale = S.sales[0];
  }
  async function loadSaleDetail() {
    if (!S.sale) { S.items = []; S.claims = []; S.invite = null; S.contribs = []; return; }
    const [i, c, v, k] = await Promise.all([
      sb.from('items').select('*').eq('sale_id', S.sale.id).order('sort').order('created_at'),
      sb.from('claims').select('id,sale_id,order_code,buyer_first_name,buyer_email,total,paid,picked_up,created_at,pay_method,status,cancelled_at,cancelled_by,items_snapshot, claim_items(item_id, items(title,size,price,contributor_id))').eq('sale_id', S.sale.id).order('created_at'),
      sb.from('sale_invites').select('sale_id,token,open').eq('sale_id', S.sale.id).maybeSingle(),
      sb.from('contributors').select('id,first_name,email,created_at').eq('sale_id', S.sale.id).order('created_at')
    ]);
    S.items = i.data || []; S.claims = c.data || []; S.invite = v.data || null; S.contribs = k.data || [];
  }
  async function refresh() { await loadSales(); await loadSaleDetail(); render(); }

  // ---------- dashboard ----------
  function render() {
    acct.innerHTML = `<span class="muted">${esc(S.user.email)}</span><button type="button" class="btn ghost" id="logout">Log out</button>`;
    if (!S.sale || S.editing === 'new') { renderSaleForm(null); return; }
    const sale = S.sale;
    const cause = S.causes.find(c => c.id === sale.cause_id);
    const gone = S.items.filter(i => i.status === 'claimed' || i.status === 'sold');
    const raised = gone.reduce((t, i) => t + Number(i.price), 0) * sale.give_pct / 100;
    const active = S.claims.filter(c => c.status !== 'cancelled');
    const paid = active.filter(c => c.paid).reduce((t, c) => t + Number(c.total), 0) * sale.give_pct / 100;
    const cashHeld = active.filter(c => c.paid && c.pay_method === 'cash').reduce((t, c) => t + Number(c.total), 0) * sale.give_pct / 100;
    const waitingN = S.items.filter(i => i.status === 'pending').length;
    const tab = (k, l, n, extra = '') => `<button type="button" class="tabbtn" role="tab" id="tab-${k}" data-tab="${k}" aria-selected="${S.tab === k}" aria-controls="tabBody">${l}${n !== undefined ? ` <span class="tabn">${n}</span>` : ''}${extra}</button>`;

    main.innerHTML = `
      ${S.sales.length > 1 ? `<div class="field no-print" style="max-width:420px"><label for="pick">Your sales</label><select id="pick">${S.sales.map(s => `<option value="${s.id}" ${s.id === sale.id ? 'selected' : ''}>${esc(s.title)} · ${fmtDate(s.pickup_date)}</option>`).join('')}</select></div>` : ''}
      <div class="row" style="align-items:flex-end;justify-content:space-between;margin-bottom:18px">
        <div style="flex:1 1 420px">
          <p class="cat" style="margin:0 0 4px">My sale · ${sale.kind === 'virtual' ? 'Virtual' : 'Driveway'} · ${esc(sale.town)}</p>
          <h1 style="font-size:34px">${esc(sale.title)}</h1>
          <p class="muted" style="margin:4px 0 0">Shop through ${fmtDate(sale.shop_closes)} · Pickup ${fmtDate(sale.pickup_date)}, ${esc(sale.pickup_window)} · ${sale.give_pct}% to ${esc(cause ? cause.name : 'a cause')}</p>
        </div>
        <div class="row no-print" style="flex:0 1 auto;gap:10px;flex-wrap:wrap">
          <span class="btn" style="flex:0 0 auto;cursor:default;background:${sale.status === 'live' ? 'var(--sage)' : 'var(--terraDk)'};border-color:transparent">${(STATUS[sale.status] || [sale.status])[0]}</span>
          <button type="button" class="btn ${S.tab === 'settings' ? '' : 'ghost'}" data-tab="settings" style="flex:0 0 auto" aria-pressed="${S.tab === 'settings'}">⚙️ Sale settings</button>
          <a class="btn ghost" style="flex:0 0 auto" href="/sale/?s=${encodeURIComponent(sale.slug)}" target="_blank" rel="noopener">View sale page</a>
          ${['live', 'paused'].includes(sale.status) ? `<button type="button" class="btn ghost" id="shareBtn" style="flex:0 0 auto">📣 Share</button>` : ''}
          <button type="button" class="btn ghost" id="newSale" style="flex:0 0 auto">+ New sale</button>
        </div>
      </div>
      ${banner()}
      ${S.shareOpen && ['live', 'paused'].includes(sale.status) ? `<div id="shareBox" class="sharebox no-print">
        <button type="button" class="linkbtn sharex" id="shareClose" aria-label="Close">✕</button>
        <p class="mineh" style="margin:0 0 4px">${S.shareOpen === 'new' ? '🎉 Your sale is live! Share it with your neighbors.' : '📣 Share your sale'}</p>
        <p class="small muted" style="margin:0 0 10px">Post it in your town’s Facebook groups, text it to friends, or email it to the cause so they can spread the word.</p>
        <div id="shareInner"><p class="small muted">Getting your link…</p></div>
      </div>` : ''}
      <div class="stats no-print">
        <div><span class="small muted">Items listed</span><b>${S.items.filter(i => i.status !== 'pending').length}${planOf(sale).limit ? `<span class="of"> of ${planOf(sale).limit}</span>` : ''}</b>
          <span class="small">${S.founder ? 'Founder · always free' : esc(planOf(sale).name) + ' plan'}</span>
          ${planOf(sale).limit ? `<span class="meter" aria-hidden="true"><i style="width:${Math.min(100, Math.round(S.items.length / planOf(sale).limit * 100))}%"></i></span>` : ''}</div>
        <div><span class="small muted">Claimed or sold</span><b>${gone.length}</b></div>
        <div><span class="small muted">Orders</span><b>${active.length}</b>${cashHeld > 0 ? `<span class="small">${money(cashHeld)} cash to pass along to ${esc(cause ? cause.name : 'the cause')}</span>` : ''}</div>
        <div style="background:var(--sage);color:var(--paper);border-color:var(--sage)"><span class="small" style="color:var(--mustard)">Pledged to the cause</span><b>${money(raised)}</b><span class="small">${money(paid)} from paid orders</span></div>
      </div>
      ${S.tab === 'settings' ? `<section class="settingsbox" aria-labelledby="setH">
          <div class="row no-print" style="align-items:center;gap:10px;margin-bottom:6px">
            <h2 id="setH" style="flex:1 1 240px;font-size:26px;margin:0">⚙️ Sale settings</h2>
            <button type="button" class="btn ghost" data-tab="items" style="flex:0 0 auto">← Back to items</button></div>
          <div id="tabBody">${saleFormHTML(sale) + contribHTML()}</div></section>`
        : `<div class="tabbar no-print" role="tablist" aria-label="Sale sections">${tab('items', 'Items', S.items.filter(i => i.status !== 'pending').length, waitingN ? ` <span class="tabn wait">${waitingN} waiting</span>` : '')}${tab('claims', 'Claims & pickup', active.length)}</div>
      <div id="tabBody" class="tabpanel" role="tabpanel" aria-labelledby="tab-${S.tab}">${S.tab === 'claims' ? claimsTab() : itemsTab()}</div>`}`;
    if (S.tab === 'settings') wireGive();
    afterRender();
  }

  const CATEGORIES = ['Shirts', 'Pants', 'Shorts', 'Sweaters', 'Jackets & coats', 'Dresses & skirts', 'Shoes', 'Accessories', "Kids' clothes", 'Costumes', 'Toys & games', 'Books', 'Home & kitchen', 'Sports gear', 'Other'];
  const CONDITIONS = ['New with tags', 'Like new', 'Excellent', 'Good', 'Well loved'];
  const catList = () => `<datalist id="catList">${CATEGORIES.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;

  async function fillShare() {
    const box = document.getElementById('shareInner'); if (!box || !S.sale) return;
    const sale = S.sale, link = await SS.shareLink(sale.slug);
    if (!document.getElementById('shareInner')) return;
    box.innerHTML = `<div class="row" style="gap:16px;align-items:center">
        <img src="${esc(link.card)}" alt="Preview of your share card" class="sharecard">
        <div style="flex:1 1 300px">
          ${SS.shareButtons(link.url, sale.title + ' · a yard sale for a cause')}
          <p class="small muted" style="margin:8px 0 0">${link.ready
            ? '✓ Your sale’s own share card (above) is ready. Facebook shows it when you post the link.'
            : 'Salli is making your sale’s own share card, with its photos. It’s usually ready within 15 minutes. Sharing now shows the Savvy Salli card instead. Tip: share once your photos are in!'}</p>
          <p class="small" style="margin:6px 0 0;word-break:break-all"><a href="${esc(link.url)}" target="_blank" rel="noopener">${esc(link.url)}</a></p>
        </div></div>`;
  }

  const addedBy = id => { const c = (S.contribs || []).find(x => x.id === id); return c ? c.first_name : ''; };

  function pendingRowHTML(i) {
    if (S.editItem === i.id) return itemFormHTML(i);
    return `<div class="irow pending">
        ${i.photo_path ? `<img src="${esc(photoUrl(i.photo_path))}" alt="">` : '<span class="noimg"></span>'}
        <div class="t"><strong>${esc(i.title)}</strong> · ${money(i.price)}<br><span class="small muted">Added by <strong>${esc(addedBy(i.contributor_id) || 'a helper')}</strong>${[i.brand, i.size, i.condition].filter(Boolean).length ? ' · ' + esc([i.brand, i.size, i.condition].filter(Boolean).join(' · ')) : ''}</span></div>
        <button type="button" class="btn" data-approve="${i.id}" style="flex:0 0 auto">Approve</button>
        <button type="button" class="btn ghost" data-edit="${i.id}" style="flex:0 0 auto" aria-label="Edit ${esc(i.title)}">Edit</button>
        <button type="button" class="btn ghost" data-del="${i.id}" style="flex:0 0 auto;color:var(--terraDk);border-color:var(--line2)">${S.armed === i.id ? 'Tap again to remove' : 'Remove'}</button>
      </div>`;
  }

  function itemRowHTML(i) {
    if (S.editItem === i.id) return itemFormHTML(i);
    return `
      <div class="irow" style="${i.status === 'hidden' ? 'opacity:.6' : ''}">
        ${i.photo_path ? `<img src="${esc(photoUrl(i.photo_path))}" alt="">` : '<span class="noimg"></span>'}
        <div class="t"><strong>${esc(i.title)}</strong><br><span class="small muted">${esc([i.brand, i.size, i.condition].filter(Boolean).join(' · '))}${i.contributor_id ? ` · by ${esc(addedBy(i.contributor_id) || 'a helper')}` : ''}</span></div>
        <label style="display:flex;align-items:center;gap:6px;margin:0">Price $<input type="text" inputmode="decimal" value="${esc(i.price)}" data-price="${i.id}" aria-label="Price for ${esc(i.title)}"></label>
        <label style="display:flex;align-items:center;gap:6px;margin:0">Status
          <select data-status="${i.id}" aria-label="Status for ${esc(i.title)}">${['available', 'claimed', 'sold', 'hidden'].map(s => `<option value="${s}" ${i.status === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></label>
        <button type="button" class="btn ghost" data-edit="${i.id}" aria-label="Edit ${esc(i.title)}">Edit</button>
        <button type="button" class="btn ghost" data-del="${i.id}" style="color:var(--terraDk);border-color:var(--line2)">${S.armed === i.id ? 'Tap again to remove' : 'Remove'}</button>
      </div>`;
  }

  // One form for adding and for editing (it = the item being edited)
  function itemFormHTML(it) {
    const e = it || {}, editing = !!it;
    return `<form id="itemForm" class="note" style="margin-bottom:16px" data-edit="${editing ? esc(it.id) : ''}">
        ${editing ? `<div class="row" style="align-items:center;gap:12px;margin-bottom:12px">
          ${it.photo_path ? `<img src="${esc(photoUrl(it.photo_path))}" alt="" width="72" height="72" style="flex:0 0 auto;object-fit:cover;border-radius:12px">` : ''}
          <p style="flex:1 1 200px;margin:0;font-weight:800;font-size:20px">Edit “${esc(it.title)}”</p></div>` : ''}
${editing ? `        <div class="salli-box">
          <div class="row" style="align-items:center;gap:12px;margin-bottom:10px">
            <img src="/img/logo.jpg" alt="" width="52" height="52" style="flex:0 0 auto;border-radius:50%">
            <div style="flex:1 1 240px"><p style="margin:0;font-weight:800;font-size:18px">${editing ? 'New photo? Ask Salli again' : 'Add with Salli'}</p>
              <p class="small muted" style="margin:2px 0 0">${editing ? 'Swap in a better photo, add a tag photo, or have Salli redraft the listing. Nothing changes until you save.' : 'Snap the item (and its tag, if it has one). Salli drafts the listing and a fair yard-sale price. You check it before it goes up.'}</p></div>
          </div>
          <div class="row" style="align-items:flex-end">
            <div class="field"><label for="i-photo">${editing ? 'Replace photo (optional)' : 'Item photo'}</label><input id="i-photo" type="file" accept="image/*"></div>
            <div class="field"><label for="i-tag">Tag photo (optional)</label><input id="i-tag" type="file" accept="image/*"></div>
            <div class="field" style="flex:0 0 auto"><button type="button" class="btn terra" id="salliBtn">${editing ? 'Ask Salli to redraft' : 'Ask Salli to draft it'}</button></div>
          </div>
          <div id="salliPrev" class="row" style="gap:10px"></div>
          <p id="salliMsg" class="small" role="status" style="margin:6px 0 0"></p>
        </div>
` : `        <p style="margin:0 0 10px;font-weight:800;font-size:18px">Add an item yourself</p>
        <div class="row" style="align-items:flex-end">
          <div class="field"><label for="i-photo">Photo</label><input id="i-photo" type="file" accept="image/*"></div>
          <div class="field"><label for="i-tag">Tag photo (optional)</label><input id="i-tag" type="file" accept="image/*"></div>
        </div>
        <div id="salliPrev" class="row" style="gap:10px"></div>
        <p id="salliMsg" class="small" role="status" style="margin:6px 0 0"></p>
        <p class="small muted" style="margin:4px 0 12px">Want Salli to write it for you? Close this and tap <strong>📸 Snap with Salli</strong>.</p>
`}
        ${editing ? '<p class="small muted" style="margin:14px 0 8px" id="salliNote">Or edit it yourself:</p>' : ''}
        <div class="row">
          <div class="field"><label for="i-title">Title</label><input id="i-title" type="text" required value="${esc(e.title || '')}"></div>
          <div class="field"><label for="i-brand">Brand</label><input id="i-brand" type="text" value="${esc(e.brand || '')}"></div>
        </div>
        <div class="row">
          <div class="field"><label for="i-size">Size</label><input id="i-size" type="text" placeholder="e.g. Men’s M" value="${esc(e.size || '')}"></div>
          <div class="field"><label for="i-cat">Category</label><input id="i-cat" type="text" list="catList" placeholder="Shirts, Toys…" value="${esc(e.category || '')}">${catList()}</div>
          <div class="field"><label for="i-cond">Condition</label><select id="i-cond">${CONDITIONS.map(c => `<option ${(e.condition || 'Like new') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="field"><label for="i-price">Price ($)</label><input id="i-price" type="number" min="0" step="0.5" required value="${e.price !== undefined && e.price !== null ? esc(e.price) : ''}"></div>
        </div>
        <p id="priceWhy" class="small muted" style="margin:-6px 0 10px"></p>
        <div class="field"><label for="i-desc">Description</label><textarea id="i-desc">${esc(e.description || '')}</textarea></div>
        <p id="salliCaution" class="error" role="alert" style="display:none"></p>
        <div class="row" style="gap:10px"><button class="btn" type="submit" style="flex:0 0 auto">${editing ? 'Save changes' : 'Add to my sale'}</button>
          ${editing ? '<button type="button" class="btn ghost" id="cancelEdit" style="flex:0 0 auto">Cancel</button>' : ''}</div>
      </form>`;
  }

  function afterRender() { if (S.shareOpen) fillShare(); }

  function itemsTab() {
    const waiting = S.items.filter(i => i.status === 'pending');
    const rows = S.items.filter(i => i.status !== 'pending').map(itemRowHTML).join('');
    return `
      <div class="row" style="align-items:center;justify-content:space-between;margin-bottom:14px;gap:10px">
        <p class="muted" style="flex:1 1 300px;margin:0">Change a price (it saves when you leave the box), mark something sold, or tap <strong>Edit</strong> to change anything, photo included.</p>
        <button type="button" class="btn" id="stackBtn" style="flex:0 0 auto">${S.stack ? 'Close Snap with Salli' : '📸 Snap with Salli'}</button>
        <button type="button" class="btn terra" id="addBtn" style="flex:0 0 auto">${S.adding ? 'Close' : '+ Add manually'}</button>
      </div>
      ${waiting.length ? `<div class="pendingbox">
        <div class="row" style="align-items:center;gap:10px;margin-bottom:8px">
          <h2 style="flex:1 1 240px;font-size:22px;margin:0">Waiting for your OK (${waiting.length})</h2>
          <button type="button" class="btn" id="approveAll" style="flex:0 0 auto">Approve all ${waiting.length}</button></div>
        <p class="small muted" style="margin:0 0 10px">Your helpers added these. They’re hidden from shoppers until you approve them. Check the photos for anything private (names, school logos, family pictures).</p>
        ${waiting.map(pendingRowHTML).join('')}</div>` : ''}
      ${S.stack ? `<div id="stack">${stackHTML()}</div>` : ''}
      ${S.adding ? itemFormHTML(null) : ''}
      <div id="itemList">${rows || '<p class="muted">No items yet. Add your first one!</p>'}</div>`;
  }

  // ---------- "Snap with Salli": one or many photos, one draft each, then review ----------
  const CARD_STATUS = { queued: 'Waiting…', uploading: 'Getting the photo ready…', drafting: 'Salli is looking…', ready: 'Drafted by Salli. Check it, then add it.', needs: 'Fill this one in yourself.', adding: 'Adding…', added: '✓ Added to your sale', skipped: 'Skipped' };
  function stackHTML() {
    const st = S.stack, cards = st.cards;
    const done = cards.filter(c => ['ready', 'needs', 'added', 'skipped'].includes(c.status)).length;
    const ready = cards.filter(c => c.status === 'ready').length;
    const added = cards.filter(c => c.status === 'added').length;
    return `<div class="note stackbox">
      <div class="row" style="align-items:center;gap:12px">
        <img src="/img/logo.jpg" alt="" width="52" height="52" style="flex:0 0 auto;border-radius:50%">
        <div style="flex:1 1 260px"><p style="margin:0;font-weight:800;font-size:18px">Snap with Salli</p>
          <p class="small muted" style="margin:2px 0 0">Pick one photo or a bunch at once, one item per photo (up to 50). Salli drafts each one while you wait, then you check them and add them.${!S.founder && (S.sale.plan || 'free') === 'free' ? ' <strong>Part of the Plus and Whole house plans</strong>, free while we test.' : ''}</p></div>
        <label class="btn terra" style="flex:0 0 auto;cursor:pointer">${cards.length ? 'Add more photos' : 'Choose photos'}<input id="stackFiles" type="file" accept="image/*" multiple style="position:absolute;width:1px;height:1px;opacity:0"></label>
      </div>
      ${st.note ? `<p class="small" style="margin:10px 0 0;color:var(--terraDk)">${esc(st.note)}</p>` : ''}
      ${cards.length ? `<div class="row" style="align-items:center;gap:10px;margin-top:12px">
        <p id="stackCount" style="flex:1 1 220px;margin:0;font-weight:700">${done} of ${cards.length} ready to check · ${added} added</p>
        <button type="button" class="btn" id="stackAddAll" style="flex:0 0 auto" ${ready ? '' : 'disabled'}>Add all ${ready || ''} drafted items</button></div>` : ''}
      <div class="stackgrid">${cards.map(cardHTML).join('')}</div>
    </div>`;
  }
  function cardHTML(c, n) {
    const d = c.draft, locked = !['ready', 'needs'].includes(c.status);
    if (c.status === 'added' || c.status === 'skipped') {
      return `<div class="scard small-card" id="sc-${n}"><img src="${c.preview}" alt=""><p style="margin:0;font-weight:700">${esc(d.title || 'Item')}</p>
        <p class="small muted" style="margin:0">${CARD_STATUS[c.status]}</p>${c.status === 'skipped' ? `<button type="button" class="linkbtn" data-sundo="${n}">Undo</button>` : ''}</div>`;
    }
    const f = (k, label, extra = '') => `<div class="field"><label for="s${n}-${k}">${label}</label><input id="s${n}-${k}" type="${/type=/.test(extra) ? 'number' : 'text'}" data-sk="${n}" data-f="${k}" value="${esc(d[k] ?? '')}" ${locked ? 'disabled' : ''} ${extra.replace(/type="[^"]*"\s*/, '')}></div>`;
    return `<div class="scard" id="sc-${n}">
      <div class="row" style="gap:10px;align-items:flex-start">
        <img src="${c.preview}" alt="" class="sthumb">
        <div style="flex:1 1 160px"><p class="small" style="margin:0;font-weight:700;color:${c.status === 'needs' && c.msg ? 'var(--terraDk)' : 'var(--sageDk, #4c6131)'}">${locked ? '<span class="spin"></span> ' : ''}${esc(CARD_STATUS[c.status])}</p>
          ${c.msg ? `<p class="small muted" style="margin:2px 0 0">${esc(c.msg)}</p>` : ''}
          ${d.caution ? `<p class="small" style="margin:4px 0 0;color:var(--terraDk)"><strong>Salli says:</strong> ${esc(d.caution)}</p>` : ''}</div>
      </div>
      ${f('title', 'Title', 'required')}
      <div class="row">${f('price', 'Price ($)', 'type="number" min="0" step="0.5" inputmode="decimal"')}${f('size', 'Size')}</div>
      ${d.price_reason ? `<p class="small muted" style="margin:-6px 0 8px">Salli’s tip: ${esc(d.price_reason)}</p>` : ''}
      <div class="row">${f('brand', 'Brand')}
        <div class="field"><label for="s${n}-condition">Condition</label><select id="s${n}-condition" data-sk="${n}" data-f="condition" ${locked ? 'disabled' : ''}>${CONDITIONS.map(x => `<option ${(d.condition || 'Like new') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      ${f('category', 'Category', 'list="catList"')}
      <div class="field"><label for="s${n}-description">Description</label><textarea id="s${n}-description" data-sk="${n}" data-f="description" rows="2" ${locked ? 'disabled' : ''}>${esc(d.description || '')}</textarea></div>
      <div class="row" style="gap:8px"><button type="button" class="btn" data-sadd="${n}" style="flex:0 0 auto" ${locked ? 'disabled' : ''}>Add to sale</button>
        <button type="button" class="btn ghost" data-sskip="${n}" style="flex:0 0 auto" ${locked ? 'disabled' : ''}>Skip</button></div>
    </div>`;
  }
  function redrawCard(n) {
    const el = document.getElementById('sc-' + n); if (el) el.outerHTML = cardHTML(S.stack.cards[n], n);
    const cnt = document.getElementById('stackCount'), all = document.getElementById('stackAddAll');
    if (cnt || all) {
      const cards = S.stack.cards, ready = cards.filter(c => c.status === 'ready').length;
      if (cnt) cnt.textContent = `${cards.filter(c => ['ready', 'needs', 'added', 'skipped'].includes(c.status)).length} of ${cards.length} ready to check · ${cards.filter(c => c.status === 'added').length} added`;
      if (all) { all.disabled = !ready; all.textContent = `Add all ${ready || ''} drafted items`; }
    }
  }
  function redrawStack() { const box = document.getElementById('stack'); if (box) box.innerHTML = stackHTML(); }
  async function redrawItems() {
    await loadSaleDetail();
    const box = document.getElementById('itemList');
    if (box) box.innerHTML = S.items.filter(i => i.status !== 'pending').map(itemRowHTML).join('') || '<p class="muted">No items yet. Add your first one!</p>';
  }

  function addStackFiles(files) {
    const st = S.stack, room = 50 - st.cards.length;
    const list = Array.from(files).filter(f => !f.type || f.type.startsWith('image/')).slice(0, Math.max(0, room));
    st.note = files.length > list.length ? `Salli takes up to 50 photos at a time, so ${files.length - list.length} were left out. Add them in the next stack.` : '';
    for (const file of list) st.cards.push({ file, preview: URL.createObjectURL(file), status: 'queued', path: null, draft: {}, msg: '' });
    redrawStack(); runStack();
  }
  async function runStack() {
    const st = S.stack; if (!st || st.running) return;
    st.running = true;
    const worker = async () => {
      for (;;) {
        if (S.stack !== st) return;
        const n = st.cards.findIndex(c => c.status === 'queued'); if (n < 0) return;
        const c = st.cards[n];
        try {
          c.status = 'uploading'; redrawCard(n);
          const blob = await preparePhoto(c.file);
          c.path = `${S.user.id}/${S.sale.id}/${Date.now()}-${n}-stack.jpg`;
          const up = await sb.storage.from('item-photos').upload(c.path, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw new Error('Photo upload failed: ' + up.error.message);
          if (st.salliOff) { c.status = 'needs'; c.msg = st.salliOff; redrawCard(n); continue; }
          c.status = 'drafting'; redrawCard(n);
          const { data, error } = await sb.functions.invoke('salli-draft', { body: { photo_path: c.path } });
          let body = data; if (error) { try { body = await error.context.json(); } catch (_) { body = null; } }
          if (body && body.draft) {
            c.draft = { ...body.draft }; c.status = body.draft.title ? 'ready' : 'needs';
            if (!body.draft.title) { c.msg = 'Salli wasn’t sure what this is.'; c.draft.price = ''; }
          } else {
            c.status = 'needs';
            if (body && (body.error === 'not_configured' || body.error === 'limit')) {
              st.salliOff = body.error === 'not_configured' ? 'Salli’s drafting isn’t switched on yet, so your photos are ready for you to fill in.' : body.message;
              c.msg = st.salliOff;
            } else c.msg = (body && body.message) || 'Salli couldn’t draft this one.';
          }
        } catch (err) { c.status = c.path ? 'needs' : 'queued'; c.msg = err.message; if (!c.path) { c.status = 'needs'; c.failed = true; } }
        redrawCard(n);
      }
    };
    await Promise.all([worker(), worker()]);
    st.running = false;
    if (S.stack === st && st.cards.some(c => c.status === 'queued')) runStack();
  }
  async function addCard(n, quiet) {
    const c = S.stack.cards[n], d = c.draft;
    if (c.failed) { c.msg = 'This photo couldn’t be uploaded. Skip it, or try it again in a new stack.'; redrawCard(n); return false; }
    const price = Number(d.price);
    if (!String(d.title || '').trim() || !(price >= 0) || d.price === '' || d.price === undefined) { c.msg = 'Add a title and a price first.'; redrawCard(n); return false; }
    c.status = 'adding'; redrawCard(n);
    const { error } = await sb.from('items').insert({ sale_id: S.sale.id, title: String(d.title).trim(), brand: d.brand || null, size: d.size || null,
      category: d.category || null, condition: d.condition || 'Like new', price, description: d.description || null, photo_path: c.path,
      sort: S.items.length + n + 1 });
    if (error) { c.status = 'ready'; c.msg = error.message; redrawCard(n); return false; }
    c.status = 'added'; c.msg = ''; redrawCard(n);
    if (!quiet) await redrawItems();
    return true;
  }

  function claimsTab() {
    const live = S.claims.filter(c => c.status !== 'cancelled'), gone = S.claims.filter(c => c.status === 'cancelled');
    if (!S.claims.length) return `<div class="note" style="text-align:center;padding:28px;border-style:dashed"><h2 style="font-size:24px;margin-bottom:6px">No claims yet</h2><p class="muted" style="margin:0">Share your sale link: <strong>${esc(location.origin)}/sale/?s=${esc(S.sale.slug)}</strong></p></div>`;
    return `
      <div class="row no-print" style="align-items:center;justify-content:space-between;margin-bottom:14px">
        <p class="muted" style="flex:1 1 300px;margin:0">Tick <strong>Paid</strong> when the Venmo arrives (look for the order number in the note) or when you collect cash, and <strong>Picked up</strong> on sale day. A no-show? <strong>Cancel</strong> puts their items back up for sale.</p>
        <button type="button" class="btn ghost" id="printBtn" style="flex:0 0 auto">Print pickup list</button>
      </div>
      <h2 class="print-only" style="display:none">${esc(S.sale.title)} · pickup ${fmtDate(S.sale.pickup_date)}</h2>
      ${live.length ? '' : '<p class="muted">No open claims right now.</p>'}
      ${live.map(c => `<div class="claim">
        <div class="row" style="align-items:center;justify-content:space-between">
          <div style="flex:1 1 260px"><strong style="font-size:18px">${esc(c.buyer_first_name)}</strong> · ${esc(c.order_code)} · <strong>${money(c.total)}</strong><span class="tag-pay ${c.pay_method === 'cash' ? 'cash' : ''}">${c.pay_method === 'cash' ? 'Cash at pickup' : 'Venmo'}</span><br>
            <a class="small" href="mailto:${esc(c.buyer_email)}?subject=${encodeURIComponent('Your Savvy Salli pickup · ' + c.order_code)}">${esc(c.buyer_email)}</a></div>
          <label style="flex:0 0 auto;display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" data-paid="${c.id}" ${c.paid ? 'checked' : ''} style="width:22px;height:22px"> Paid</label>
          <label style="flex:0 0 auto;display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" data-pick="${c.id}" ${c.picked_up ? 'checked' : ''} style="width:22px;height:22px"> Picked up</label>
          ${c.paid ? '' : `<button type="button" class="btn ghost no-print" data-cancel="${c.id}" style="flex:0 0 auto;color:var(--terraDk);border-color:var(--line2)">${S.armed === 'c' + c.id ? 'Tap again to cancel' : 'Cancel'}</button>`}
        </div>
        <ul style="margin:10px 0 0;padding-left:20px">${(c.claim_items || []).map(ci => `<li>${esc(ci.items ? ci.items.title : 'Item')} ${ci.items ? '· ' + esc(ci.items.size || '') + ' · ' + money(ci.items.price) : ''}${ci.items && ci.items.contributor_id ? ` <span class="pill">${esc(addedBy(ci.items.contributor_id) || 'helper')}’s</span>` : ''}</li>`).join('')}</ul>
      </div>`).join('')}
      ${gone.length ? `<details class="no-print" style="margin-top:18px"><summary class="muted" style="cursor:pointer">Cancelled claims (${gone.length})</summary>
        ${gone.map(c => `<div class="claim cancelled"><strong>${esc(c.buyer_first_name)}</strong> · ${esc(c.order_code)} · ${money(c.total)}
          <span class="small muted">· cancelled by ${c.cancelled_by === 'seller' ? 'you' : 'the buyer'}</span>
          <ul style="margin:6px 0 0;padding-left:20px">${(c.items_snapshot || []).map(i => `<li>${esc(i.title)} · ${money(i.price)}</li>`).join('')}</ul></div>`).join('')}</details>` : ''}`;
  }

  function contribHTML() {
    const v = S.invite, host = (S.sale.plan || 'free') === 'host';
    const counts = id => { const mine = S.items.filter(i => i.contributor_id === id); return `${mine.length} item${mine.length === 1 ? '' : 's'}${mine.some(i => i.status === 'pending') ? ` · ${mine.filter(i => i.status === 'pending').length} waiting` : ''}`; };
    if (!v) return `<div class="note contribbox"><h2 style="font-size:24px;margin:0 0 6px">👪 Invite helpers</h2>
      <p class="muted" style="margin:0 0 12px">Let family or friends add their own things to this sale. They open a link, type their first name, and snap photos with Salli. Nothing goes public until you approve it, and each helper only sees their own items.</p>
      <button type="button" class="btn terra" id="makeInvite" style="flex:0 0 auto">Create a “Contribute items” link</button></div>`;
    const url = location.origin + '/contribute/?t=' + v.token, msg = encodeURIComponent('Help with my yard sale! Add things you’d like to sell here: ' + url);
    return `<div class="note contribbox">
      <div class="row" style="align-items:center;gap:10px"><h2 style="flex:1 1 240px;font-size:24px;margin:0">👪 Helpers</h2>
        <button type="button" class="btn ${v.open ? '' : 'ghost'}" id="toggleInvite" style="flex:0 0 auto">${v.open ? 'Collecting items: On' : 'Collecting items: Off'}</button></div>
      <p class="muted" style="margin:6px 0 10px">${v.open ? 'Anyone with this link can add items, which wait for your OK. Each helper sees only their own.' : 'The link is switched off: helpers can see their items but can’t add new ones.'}${host ? ' Helpers must give an email, since this is a nonprofit-hosted sale.' : ' Email is optional for helpers.'}</p>
      <p class="small" style="margin:0 0 8px;word-break:break-all"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p>
      <div class="sharebtns">
        <button type="button" class="btn ghost" data-share-copy="${esc(url)}">Copy link</button>
        <a class="btn ghost" href="sms:?&body=${msg}">Text</a>
        <a class="btn ghost" href="mailto:?subject=${encodeURIComponent('Help with my yard sale')}&body=${msg}">Email</a>
        <button type="button" class="btn ghost" id="resetInvite" style="color:var(--terraDk)">${S.armed === 'reset' ? 'Tap again: old link stops working' : 'Make a new link'}</button>
      </div>
      <h3 style="font-size:18px;margin:16px 0 6px">Who’s helping (${(S.contribs || []).length})</h3>
      ${(S.contribs || []).length ? `<ul style="margin:0;padding-left:20px">${S.contribs.map(c => `<li><strong>${esc(c.first_name)}</strong>${c.email ? ` · <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''} · ${counts(c.id)}</li>`).join('')}</ul>` : '<p class="small muted" style="margin:0">No one yet. Share the link to get started!</p>'}
    </div>`;
  }

  function saleFormHTML(sale) {
    const s = sale || { title: '', description: '', town: 'Melrose', zip: '02176', kind: 'virtual', shop_closes: '', pickup_date: '', pickup_window: '10am–1pm', cause_id: (S.causes[0] || {}).id, give_pct: 100, status: 'draft' };
    return `<form id="saleForm" class="note" style="max-width:720px;padding:24px">
      ${sale ? '' : `${S.sales.length ? '' : `<div class="welcome">
        <p style="margin:0;font:700 22px/1.2 Fredoka,sans-serif">Welcome to Savvy Salli! 👋</p>
        <p style="margin:6px 0 0">Let’s set up your first yard sale. It takes about two minutes, and it stays hidden (Draft) until you’re ready.</p>
        <p class="small" style="margin:8px 0 0">Signed in as <strong>${esc(S.user.email)}</strong>. Not you? <button type="button" class="linkbtn" id="logout">Log out</button> · Just looking? <a href="/">See all yard sales</a></p>
      </div>`}<h1 style="font-size:30px;margin-bottom:12px">Start a yard sale</h1>`}
      <div class="field"><label for="s-title">Sale name</label><input id="s-title" type="text" value="${esc(s.title)}" required placeholder="e.g. Spring closet clean-out"></div>
      <div class="field"><label for="s-desc">Short description</label><textarea id="s-desc">${esc(s.description || '')}</textarea></div>
      <div class="row">
        <div class="field"><label for="s-town">Town</label><input id="s-town" type="text" value="${esc(s.town)}" required></div>
        <div class="field"><label for="s-zip">Zip</label><input id="s-zip" type="text" inputmode="numeric" maxlength="5" value="${esc(s.zip)}" required></div>
        <div class="field"><label for="s-kind">Type</label><select id="s-kind"><option value="virtual" ${s.kind === 'virtual' ? 'selected' : ''}>Virtual · pickup window</option><option value="driveway" ${s.kind === 'driveway' ? 'selected' : ''}>Driveway sale</option></select></div>
      </div>
      <div class="row">
        <div class="field"><label for="s-close">Last day to claim</label><input id="s-close" type="date" value="${esc(s.shop_closes)}" required></div>
        <div class="field"><label for="s-pick">Pickup day</label><input id="s-pick" type="date" value="${esc(s.pickup_date)}" required></div>
        <div class="field"><label for="s-win">Pickup window</label><input id="s-win" type="text" value="${esc(s.pickup_window)}" required></div>
      </div>
      <p class="small muted" style="margin:0 0 14px">Your pickup address is never shown on the site. Email it to buyers from the Claims tab before pickup day.</p>
      <div class="row" style="align-items:flex-end">
        <div class="field"><label for="s-cause">Cause</label><select id="s-cause">${S.causes.map(c => `<option value="${c.id}" ${c.id === s.cause_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="__new" ${S.causes.length ? '' : 'selected'}>+ Add a new cause…</option></select></div>
        <div id="newCause" class="newcause" style="flex:1 1 100%;display:none">
          <p style="margin:0 0 8px;font-weight:800">Your new cause</p>
          <div class="row">
            <div class="field"><label for="n-name">Cause name</label><input id="n-name" type="text" maxlength="80" placeholder="e.g. Melrose Youth Hockey"></div>
            <div class="field"><label for="n-venmo">Their Venmo (optional)</label><input id="n-venmo" type="text" placeholder="@their-handle"></div>
          </div>
          <p class="small muted" style="margin:0">Buyers pay the cause directly. With no Venmo, buyers pay cash at pickup and you pass it along.</p>
        </div>
        <div class="field"><label for="s-cname">Cause contact name (optional)</label><input id="s-cname" type="text" autocomplete="off" maxlength="80" placeholder="e.g. Jen Smith"></div>
        <div class="field"><label for="s-cemail">Cause contact email (optional)</label><input id="s-cemail" type="email" autocomplete="off" placeholder="name@their-org.org">
          <p class="small muted" style="margin:2px 0 0" id="cemailHint">Private. They get one email when the sale goes live and a summary after.</p></div>
        <div class="field"><label for="s-status">Status</label><select id="s-status">${Object.entries(STATUS).map(([v, [l]]) => `<option value="${v}" ${s.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <p class="small muted" style="margin:2px 0 0" id="statusHint">${esc(STATUS[s.status][1])}</p></div>
      </div>
      <div class="field"><label for="s-plan">Plan</label><select id="s-plan">${Object.entries(PLANS).map(([k, p]) => `<option value="${k}" ${(s.plan || 'free') === k ? 'selected' : ''}>${esc(p.name)} · ${p.limit ? 'up to ' + p.limit + ' items' : 'no item limit'} · ${esc(p.price)}</option>`).join('')}</select>
        <p class="small muted" style="margin:2px 0 0">${S.founder ? 'You’re the founder: every plan is free for you, always.' : 'Payments aren’t switched on yet, so every plan is free while we test.'} Plus and Whole house include 📸 Snap with Salli for big batches.</p></div>
      <div class="field"><label for="s-give">Your giving: <span id="giveOut">${s.give_pct}</span>% to the cause</label>
        <input id="s-give" type="range" min="20" max="100" step="5" value="${s.give_pct}" style="width:100%;accent-color:var(--sage)">
        <p class="small muted" style="margin:2px 0 0">Keep some, give some, or give it all. The minimum is 20%.</p></div>
      <div class="row" style="gap:10px"><button class="btn" type="submit" style="flex:0 0 auto">${sale ? 'Save changes' : 'Create my sale'}</button>
      ${!sale && S.sales.length ? '<button type="button" class="btn ghost" id="cancelNew" style="flex:0 0 auto">Cancel</button>' : ''}</div>
    </form>
`;
  }
  function renderSaleForm(sale) { main.innerHTML = banner() + saleFormHTML(sale); wireGive(); }
  function wireGive() {
    const g = document.getElementById('s-give'); if (g) g.addEventListener('input', () => { document.getElementById('giveOut').textContent = g.value; });
    const c = document.getElementById('s-cause'); if (c) { c.addEventListener('change', showContactHint); showContactHint(); }
    const st = document.getElementById('s-status'), sh = document.getElementById('statusHint');
    if (st && sh) st.addEventListener('change', () => { sh.textContent = (STATUS[st.value] || ['', ''])[1]; });
  }
  async function showContactHint() {
    const c = document.getElementById('s-cause'), h = document.getElementById('cemailHint');
    const nc = document.getElementById('newCause');
    if (nc && c) { nc.style.display = c.value === '__new' ? '' : 'none'; if (c.value === '__new') { const n = document.getElementById('n-name'); if (n && document.activeElement === c) n.focus(); } }
    if (!c || !h || !c.value) return;
    if (c.value === '__new') { h.textContent = 'Private, never shown on the site. They get one email when the sale goes live and a summary after.'; return; }
    const { data } = await sb.rpc('cause_contact_hint', { p_cause: c.value });
    if (document.getElementById('s-cause') !== c) return;
    h.textContent = data
      ? 'On file: ' + data + '. Leave blank to keep it. Private, never shown on the site.'
      : 'None on file. Private. They get one email when the sale goes live and a summary after.';
  }

  // ---------- actions ----------
  async function saveSale(f) {
    const v = id => f.querySelector(id).value;
    const row = { title: v('#s-title').trim(), description: v('#s-desc').trim(), town: v('#s-town').trim(), zip: v('#s-zip').trim(), kind: v('#s-kind'),
      shop_closes: v('#s-close'), pickup_date: v('#s-pick'), pickup_window: v('#s-win').trim(),
      cause_id: v('#s-cause') || null, give_pct: Number(v('#s-give')), status: v('#s-status'), plan: v('#s-plan') || 'free' };
    if (!/^\d{5}$/.test(row.zip)) { say('', 'Please enter a 5-digit zip code.'); return rerender(f); }
    if (row.shop_closes > row.pickup_date) { say('', 'The last day to claim should be on or before pickup day.'); return rerender(f); }
    if (row.cause_id === '__new') {
      const name = v('#n-name').trim(), venmo = v('#n-venmo').trim();
      if (!name) { say('', 'Please give your new cause a name.'); return rerender(f); }
      const nc = await sb.from('causes').insert({ name, venmo: venmo ? (venmo.startsWith('@') ? venmo : '@' + venmo) : null, created_by: S.user.id }).select('id').single();
      if (nc.error) { say('', nc.error.message); return rerender(f); }
      row.cause_id = nc.data.id;
      S.causes.push({ id: nc.data.id, name, venmo });
    }
    const cemail = v('#s-cemail').trim(), cname = v('#s-cname').trim();
    if ((cemail || cname) && row.cause_id) {
      const ce = await sb.rpc('set_cause_contact', { p_cause: row.cause_id, p_email: cemail || null, p_name: cname || null });
      if (ce.error) { say('', ce.error.message); return rerender(f); }
    }
    const wasLive = S.sale && S.editing !== 'new' && S.sale.status === 'live';
    let res;
    if (S.sale && S.editing !== 'new') res = await sb.from('sales').update(row).eq('id', S.sale.id).select().single();
    else res = await sb.from('sales').insert({ ...row, slug: slugify(row.title), seller_id: S.user.id }).select().single();
    if (res.error) { say('', res.error.message); return rerender(f); }
    S.sale = res.data; S.editing = false; S.tab = 'items';
    if (row.status === 'live' && !wasLive) S.shareOpen = 'new';
    say({ live: 'Saved. Your sale is live!', paused: 'Saved. Your sale is paused: the page stays up, but no new claims.', closed: 'Saved. Your sale is closed.' }[row.status]
      || 'Saved. It’s a Draft, hidden until you set the status to Live.');
    await refresh();
  }
  // With the form given, show the problem above it and keep what was typed
  function rerender(f) {
    if (f && f.isConnected) {
      let e = main.querySelector('p.error');
      if (!e) { e = document.createElement('p'); e.className = 'error'; e.setAttribute('role', 'alert'); main.prepend(e); }
      e.textContent = S.err; S.err = '';
      e.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (!S.sale || S.editing === 'new') renderSaleForm(null); else render();
  }

  // ---------- photos: shrink and strip hidden data (like GPS location) before upload ----------
  async function preparePhoto(file) {
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) {
      try { img = await createImageBitmap(file); }
      catch (_) { throw new Error('That photo format can’t be opened here. Please use a JPG or PNG. (On iPhone: Settings → Camera → Formats → Most Compatible.)'); }
    }
    const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    if (img.close) img.close();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) throw new Error('Could not prepare that photo. Please try another.');
    return blob;
  }
  // Upload the file in an input once; remember the path so "Ask Salli" and "Add" share it
  async function uploadFrom(sel, kind) {
    const input = main.querySelector(sel); const file = input && input.files[0];
    if (!file) return null;
    const key = file.name + '|' + file.size + '|' + file.lastModified;
    if (S.up[kind] && S.up[kind].key === key) return S.up[kind].path;
    const blob = await preparePhoto(file);
    const path = `${S.user.id}/${S.sale.id}/${Date.now()}-${kind}.jpg`;
    const up = await sb.storage.from('item-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw new Error('Photo upload failed: ' + up.error.message);
    S.up[kind] = { key, path };
    return path;
  }
  function salliSay(text, bad) {
    const m = document.getElementById('salliMsg'); if (!m) return;
    m.textContent = text || ''; m.style.color = bad ? 'var(--terraDk)' : '';
  }
  function showPreview() {
    const box = document.getElementById('salliPrev'); if (!box) return;
    box.innerHTML = '';
    ['#i-photo', '#i-tag'].forEach(sel => {
      const f = main.querySelector(sel); const file = f && f.files[0]; if (!file) return;
      const im = document.createElement('img'); im.alt = ''; im.width = 88; im.height = 88;
      im.style.cssText = 'flex:0 0 auto;object-fit:cover;border-radius:12px;border:1px solid var(--line2)';
      im.src = URL.createObjectURL(file); box.appendChild(im);
    });
  }
  async function askSalli() {
    const btn = document.getElementById('salliBtn');
    const form = main.querySelector('#itemForm');
    const editing = form && form.dataset.edit ? S.items.find(i => i.id === form.dataset.edit) : null;
    const stored = p => p && !p.startsWith('/') ? p : null;   // photos in storage, not the site's own images
    if (!main.querySelector('#i-photo').files[0] && !(editing && stored(editing.photo_path)))
      return salliSay(editing ? 'Salli can’t read this older photo. Choose a new photo, then ask her.' : 'Add an item photo first, then ask Salli.', true);
    btn.disabled = true; btn.textContent = 'Salli is looking…'; salliSay('Getting your photos ready…');
    try {
      const photo_path = (await uploadFrom('#i-photo', 'photo')) || (editing && stored(editing.photo_path));
      const tag_path = (await uploadFrom('#i-tag', 'tag')) || (editing && stored(editing.tag_path)) || null;
      salliSay('Salli is looking at your photos…');
      const { data, error } = await sb.functions.invoke('salli-draft', { body: { photo_path, tag_path } });
      let body = data;
      if (error) { try { body = await error.context.json(); } catch (_) { body = null; } }
      if (!body || !body.draft) {
        const msg = body && body.error === 'not_configured'
          ? 'Salli’s drafting isn’t switched on yet. Your photo is ready, so just fill in the details below.'
          : (body && body.message) || 'Salli couldn’t reach her notes just now. Please fill in the details below.';
        return salliSay(msg, body && body.error !== 'not_configured');
      }
      fillDraft(body.draft);
    } catch (err) { salliSay(err.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Ask Salli again'; }
  }
  function fillDraft(d) {
    const set = (id, v) => { const el = main.querySelector(id); if (el && v !== undefined && v !== null && v !== '') el.value = v; };
    set('#i-title', d.title); set('#i-brand', d.brand); set('#i-size', d.size); set('#i-cat', d.category);
    set('#i-cond', d.condition); set('#i-price', d.price); set('#i-desc', d.description);
    const why = document.getElementById('priceWhy'); if (why) why.textContent = d.price_reason ? 'Salli’s pricing tip: ' + d.price_reason : '';
    const c = document.getElementById('salliCaution');
    if (c) { c.textContent = d.caution ? 'Salli says: ' + d.caution : ''; c.style.display = d.caution ? '' : 'none'; }
    const n = document.getElementById('salliNote'); if (n) n.innerHTML = '<strong>Drafted by Salli, checked by you.</strong> Fix anything that’s off, then ' + (main.querySelector('#itemForm[data-edit]:not([data-edit=""])') ? 'save it.' : 'add it.');
    salliSay('Done! Look it over below.');
    const t = main.querySelector('#i-title'); if (t) t.focus();
  }

  async function saveItem(f) {
    const v = id => f.querySelector(id).value.trim();
    const editId = f.dataset.edit || null;
    const btn = f.querySelector('button[type=submit]'); const label = btn.textContent; btn.disabled = true; btn.textContent = 'Saving…';
    let photo_path = null, tag_path = null;
    try {
      photo_path = await uploadFrom('#i-photo', 'photo');
      tag_path = await uploadFrom('#i-tag', 'tag');
    } catch (err) {
      btn.disabled = false; btn.textContent = label;
      return salliSay(err.message, true);
    }
    const row = { title: v('#i-title'), brand: v('#i-brand') || null, size: v('#i-size') || null, category: v('#i-cat') || null,
      condition: f.querySelector('#i-cond').value, price: Number(f.querySelector('#i-price').value), description: v('#i-desc') || null };
    if (photo_path) row.photo_path = photo_path;
    if (tag_path) row.tag_path = tag_path;
    const { error } = editId
      ? await sb.from('items').update(row).eq('id', editId)
      : await sb.from('items').insert({ ...row, sale_id: S.sale.id, photo_path, tag_path, sort: S.items.length + 1 });
    if (error) { btn.disabled = false; btn.textContent = label; say('', error.message); return rerender(f); }
    say(editId ? 'Changes saved.' : 'Item added.');
    S.adding = false; S.editItem = null; S.up = {};
    await loadSaleDetail(); render();
  }

  main.addEventListener('click', async e => {
    if (e.target.id === 'logout') { await sb.auth.signOut(); return; }
    if (e.target.id === 'otherEmail') { say(''); return renderLogin(false); }
    const t = e.target;
    const tab = t.closest('[data-tab]'); if (tab) { S.tab = tab.dataset.tab; say(''); return render(); }
    if (t.id === 'addBtn') { S.adding = !S.adding; S.editItem = null; S.up = {}; say(''); return render(); }
    if (t.id === 'stackBtn') {
      if (S.stack && S.stack.cards.some(c => ['ready', 'needs', 'queued', 'uploading', 'drafting'].includes(c.status)) && S.armed !== 'stack') {
        S.armed = 'stack'; t.textContent = 'Some drafts aren’t added yet. Tap again to close'; return;
      }
      S.armed = null; S.stack = S.stack ? null : { cards: [], running: false, salliOff: '', note: '' }; S.adding = false; S.editItem = null; say('');
      await loadSaleDetail(); return render();
    }
    if (t.id === 'stackAddAll') {
      t.disabled = true;
      for (let n = 0; n < S.stack.cards.length; n++) if (S.stack.cards[n].status === 'ready') await addCard(n, true);
      return redrawItems();
    }
    const sadd = t.closest('[data-sadd]'); if (sadd) return addCard(Number(sadd.dataset.sadd));
    const sskip = t.closest('[data-sskip]'); if (sskip) { const c = S.stack.cards[Number(sskip.dataset.sskip)]; c.prev = c.status; c.status = 'skipped'; return redrawCard(Number(sskip.dataset.sskip)); }
    const sundo = t.closest('[data-sundo]'); if (sundo) { const c = S.stack.cards[Number(sundo.dataset.sundo)]; c.status = c.prev || 'needs'; return redrawCard(Number(sundo.dataset.sundo)); }
    const ed = t.closest('[data-edit]');
    if (ed && ed.tagName === 'BUTTON') { S.editItem = ed.dataset.edit; S.adding = false; S.up = {}; say(''); render(); const fm = document.getElementById('itemForm'); if (fm) fm.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    if (t.id === 'cancelEdit') { S.editItem = null; S.up = {}; return render(); }
    if (t.id === 'salliBtn') return askSalli();
    const ap = t.closest('[data-approve]');
    if (ap) { const { error } = await sb.from('items').update({ status: 'available' }).eq('id', ap.dataset.approve); say(error ? '' : 'Approved. It’s now in your sale.', error ? error.message : ''); await loadSaleDetail(); return render(); }
    if (t.id === 'approveAll') { const { error } = await sb.from('items').update({ status: 'available' }).eq('sale_id', S.sale.id).eq('status', 'pending'); say(error ? '' : 'All approved. They’re now in your sale.', error ? error.message : ''); await loadSaleDetail(); return render(); }
    if (t.id === 'makeInvite') { const { error } = await sb.from('sale_invites').insert({ sale_id: S.sale.id }); say(error ? '' : 'Your link is ready. Share it with your helpers!', error ? error.message : ''); await loadSaleDetail(); return render(); }
    if (t.id === 'toggleInvite') { await sb.from('sale_invites').update({ open: !S.invite.open }).eq('sale_id', S.sale.id); await loadSaleDetail(); return render(); }
    if (t.id === 'resetInvite') {
      if (S.armed !== 'reset') { S.armed = 'reset'; return render(); }
      S.armed = null; const { error } = await sb.from('sale_invites').update({ token: crypto.randomUUID() }).eq('sale_id', S.sale.id);
      say(error ? '' : 'New link made. The old one no longer works. Helpers keep the items they already added.', error ? error.message : ''); await loadSaleDetail(); return render();
    }
    if (t.id === 'shareBtn') { S.shareOpen = S.shareOpen ? false : 'again'; render(); const sb2 = document.getElementById('shareBox'); if (sb2) sb2.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (t.id === 'shareClose') { S.shareOpen = false; return render(); }
    if (t.id === 'newSale') { S.editing = 'new'; say(''); return renderSaleForm(null); }
    if (t.id === 'cancelNew') { S.editing = false; return render(); }
    if (t.id === 'printBtn') { document.querySelectorAll('.print-only').forEach(x => x.style.display = 'block'); window.print(); return; }
    const can = t.closest('[data-cancel]');
    if (can) {
      const id = can.dataset.cancel;
      if (S.armed !== 'c' + id) { S.armed = 'c' + id; return render(); }
      S.armed = null;
      const { error } = await sb.rpc('seller_cancel_claim', { p_claim: id });
      say(error ? '' : 'Claim cancelled. Those items are back up for sale, and the buyer got an email.', error ? error.message : '');
      await loadSaleDetail(); return render();
    }
    const del = t.closest('[data-del]');
    if (del) {
      const id = del.dataset.del;
      if (S.armed !== id) { S.armed = id; return render(); }
      S.armed = null;
      const { error } = await sb.from('items').delete().eq('id', id);
      if (error) say('', error.message.includes('foreign') ? 'This item has a claim, so it can’t be removed. Mark it Hidden instead.' : error.message); else say('Item removed.');
      await loadSaleDetail(); return render();
    }
  });
  acct.addEventListener('click', async e => { if (e.target.id === 'logout') { await sb.auth.signOut(); } });

  main.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset && t.dataset.sk !== undefined && S.stack) S.stack.cards[Number(t.dataset.sk)].draft[t.dataset.f] = t.value;
  });
  main.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'i-photo' || t.id === 'i-tag') { showPreview(); salliSay(''); return; }
    if (t.id === 'stackFiles') { if (t.files.length) addStackFiles(t.files); return; }
    if (t.dataset.sk !== undefined) { S.stack.cards[Number(t.dataset.sk)].draft[t.dataset.f] = t.value; return; }
    if (t.id === 'pick') { S.sale = S.sales.find(s => s.id === t.value); S.tab = 'items'; await loadSaleDetail(); return render(); }
    if (t.dataset.price) {
      const n = Number(String(t.value).replace(/[^\d.]/g, ''));
      if (!(n >= 0)) { say('', 'Please enter a price like 8 or 7.50.'); return render(); }
      const { error } = await sb.from('items').update({ price: n }).eq('id', t.dataset.price);
      say(error ? '' : 'Price saved.', error ? error.message : ''); await loadSaleDetail(); return render();
    }
    if (t.dataset.status) {
      const { error } = await sb.from('items').update({ status: t.value }).eq('id', t.dataset.status);
      say(error ? '' : 'Status saved.', error ? error.message : ''); await loadSaleDetail(); return render();
    }
    if (t.dataset.paid || t.dataset.pick) {
      const patch = t.dataset.paid ? { paid: t.checked } : { picked_up: t.checked };
      const { error } = await sb.from('claims').update(patch).eq('id', t.dataset.paid || t.dataset.pick);
      if (error) say('', error.message); await loadSaleDetail(); return render();
    }
  });

  // ---------- start ----------
  async function start(session) {
    S.user = session ? session.user : null;
    if (!S.user) { S.sale = null; S.shareOpen = false; S.stack = null; say(''); return renderLogin(false); }
    say(''); await refresh();
  }
  sb.auth.onAuthStateChange((_event, session) => { if ((session && session.user && session.user.id) !== (S.user && S.user.id)) start(session); });
  sb.auth.getSession().then(({ data }) => start(data.session));
})();
