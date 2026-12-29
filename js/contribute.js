// Contribute items to someone's sale, from their private "Contribute items" link.
// Contributors are guests: they give a first name (and an email when the sale asks),
// snap photos, Salli drafts each item, and everything waits for the seller's OK.
(async function () {
  const { esc, money, fmtDate, photoUrl } = SS;
  const main = document.getElementById('main');
  const q = new URLSearchParams(location.search);
  const token = q.get('t') || '';
  const CATEGORIES = ['Shirts', 'Pants', 'Shorts', 'Sweaters', 'Jackets & coats', 'Dresses & skirts', 'Shoes', 'Accessories', "Kids' clothes", 'Costumes', 'Toys & games', 'Books', 'Home & kitchen', 'Sports gear', 'Other'];
  const CONDITIONS = ['New with tags', 'Like new', 'Excellent', 'Good', 'Well loved'];
  const ST = { landing: null, user: null, me: null, items: [], cards: [], running: false, salliOff: '', msg: '', err: '' };
  const box = inner => `<div class="wrap" style="max-width:980px;padding-block:28px 56px">${inner}</div>`;
  const note = (h, p) => box(`<div class="note" style="max-width:560px;margin:0 auto;padding:28px;border-radius:22px;text-align:center"><h1 style="font-size:28px;margin-bottom:8px">${h}</h1><p class="muted" style="margin:0">${p}</p></div>`);
  const isUuid = v => /^[0-9a-f-]{36}$/i.test(v || '');

  if (!isUuid(token)) { main.innerHTML = note('That link doesn’t look right', 'Please use the full “Contribute items” link the seller sent you.'); return; }

  // ---------- who's here ----------
  const { data: land } = await sb.rpc('contrib_landing', { p_token: token });
  ST.landing = Array.isArray(land) ? land[0] : land;
  if (!ST.landing) { main.innerHTML = note('This link isn’t working', 'It may have been switched off or replaced. Ask the seller for their newest link.'); return; }

  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const r = await sb.auth.signInAnonymously();
    if (r.error) { main.innerHTML = note('Contributing isn’t switched on yet', 'Please let the seller know, and try again a little later.'); return; }
    session = r.data.session;
  }
  ST.user = session.user;
  // re-check now that we're signed in (it knows if this is your own sale)
  { const { data } = await sb.rpc('contrib_landing', { p_token: token }); ST.landing = (Array.isArray(data) ? data[0] : data) || ST.landing; }
  if (ST.landing.is_my_sale) { main.innerHTML = note('This is your own sale', 'This is the link you share with helpers. To add items yourself, use your <a href="/seller">dashboard</a>.'); return; }

  // came back from the welcome email on a new device?
  if (isUuid(q.get('c')) && isUuid(q.get('k'))) {
    await sb.rpc('reclaim_contributor', { p_id: q.get('c'), p_key: q.get('k') });
    history.replaceState(null, '', location.pathname + '?t=' + encodeURIComponent(token));
  }
  await loadMe();
  render();

  async function loadMe() {
    const { data } = await sb.rpc('my_contributor', { p_token: token });
    ST.me = (Array.isArray(data) ? data[0] : data) || null;
    if (ST.me) {
      const it = await sb.from('items').select('id,title,price,status,photo_path,created_at').eq('contributor_id', ST.me.id).order('created_at', { ascending: false });
      ST.items = it.data || [];
    }
  }

  // ---------- pages ----------
  function header() {
    const L = ST.landing;
    return `<div class="note contribhead">
      <img src="/img/logo.jpg" alt="" width="64" height="64" style="flex:0 0 auto;border-radius:50%">
      <div style="flex:1 1 280px">
        <p class="cat" style="margin:0 0 2px">You’re invited to contribute</p>
        <h1 style="font-size:clamp(26px,4vw,36px);margin:0">${esc(L.title)}</h1>
        <p class="muted" style="margin:4px 0 0">${esc(L.town || '')}${L.pickup_date ? ' · Pickup ' + fmtDate(L.pickup_date) : ''}${L.cause_name ? ' · Supports ' + esc(L.cause_name) : ''}</p>
      </div></div>`;
  }
  function render() {
    const L = ST.landing;
    if (!L.open) { main.innerHTML = box(header() + `<div class="note" style="text-align:center;padding:24px"><h2 style="font-size:24px;margin-bottom:6px">This sale isn’t collecting items right now</h2><p class="muted" style="margin:0">Thanks for checking! The seller has switched contributions off.</p></div>` + (ST.me ? myItemsHTML() : '')); return; }
    if (!ST.me) {
      main.innerHTML = box(header() + `<form id="joinForm" class="note" style="max-width:520px;padding:24px;border-radius:20px">
        <h2 style="font-size:24px;margin-bottom:6px">Hi! Who’s helping?</h2>
        <p class="muted" style="margin:0 0 14px">Snap photos of things you’d like to sell, and Salli writes the listings. The seller checks everything before it goes up for sale.</p>
        ${ST.err ? `<p class="error" role="alert">${esc(ST.err)}</p>` : ''}
        <div class="field"><label for="jn">Your first name</label><input id="jn" type="text" maxlength="40" autocomplete="given-name" required></div>
        <div class="field"><label for="je">Your email ${L.email_required ? '' : '(optional)'}</label><input id="je" type="email" autocomplete="email" ${L.email_required ? 'required' : ''}>
          <p class="small muted" style="margin:2px 0 0">${L.email_required ? 'So the organizer can reach you about drop-off. ' : ''}We’ll email you a link to come back to your items on any device.</p></div>
        <button class="btn big terra" type="submit" style="width:100%">Start adding items</button>
      </form>`);
      return;
    }
    main.innerHTML = box(header() + `
      ${ST.msg ? `<p class="ok" role="status">${esc(ST.msg)}</p>` : ''}${ST.err ? `<p class="error" role="alert">${esc(ST.err)}</p>` : ''}
      <p style="font-size:19px;margin:0 0 14px"><strong>Hi ${esc(ST.me.first_name)}! 👋</strong> Thanks for helping. Anything you add waits for the seller’s OK before it goes up for sale.</p>
      <div id="snap">${snapHTML()}</div>
      ${myItemsHTML()}
      ${catList()}`);
    ST.msg = ''; ST.err = '';
  }
  const catList = () => `<datalist id="catList">${CATEGORIES.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;

  function myItemsHTML() {
    const label = { pending: ['Waiting for OK', ''], available: ['Approved · for sale', 'live'], claimed: ['Claimed! 🎉', 'live'], sold: ['Sold! 🎉', 'live'], hidden: ['Not listed', ''] };
    return `<div id="myItems"><h2 style="font-size:24px;margin:22px 0 10px">Your items (${ST.items.length})</h2>
      ${ST.items.length ? ST.items.map(i => `<div class="irow">
        ${i.photo_path ? `<img src="${esc(photoUrl(i.photo_path))}" alt="">` : '<span class="noimg"></span>'}
        <div class="t"><strong>${esc(i.title)}</strong><br><span class="small muted">${money(i.price)}</span></div>
        <span class="pill ${(label[i.status] || ['', ''])[1]}" style="flex:0 0 auto">${(label[i.status] || [i.status])[0]}</span>
        ${i.status === 'pending' ? `<button type="button" class="btn ghost" data-rm="${i.id}" style="flex:0 0 auto;color:var(--terraDk);border-color:var(--line2)">${ST.armed === i.id ? 'Tap again to remove' : 'Remove'}</button>` : ''}
      </div>`).join('') : '<p class="muted">Nothing yet. Your first photo is just a tap away!</p>'}</div>`;
  }

  // ---------- Snap with Salli (same flow as the seller's) ----------
  const CARD = { queued: 'Waiting…', uploading: 'Getting the photo ready…', drafting: 'Salli is looking…', ready: 'Drafted by Salli. Check it, then add it.', needs: 'Fill this one in yourself.', adding: 'Adding…', added: '✓ Added. Waiting for the seller’s OK', skipped: 'Skipped' };
  function snapHTML() {
    const cards = ST.cards, ready = cards.filter(c => c.status === 'ready').length;
    return `<div class="note stackbox">
      <div class="row" style="align-items:center;gap:12px">
        <div style="flex:1 1 260px"><p style="margin:0;font-weight:800;font-size:18px">📸 Snap with Salli</p>
          <p class="small muted" style="margin:2px 0 0">Choose one photo or a bunch, one item per photo. Good light and a plain background help Salli most.</p></div>
        <label class="btn terra" style="flex:0 0 auto;cursor:pointer">${cards.length ? 'Add more photos' : 'Choose photos'}<input id="snapFiles" type="file" accept="image/*" multiple style="position:absolute;width:1px;height:1px;opacity:0"></label>
      </div>
      ${cards.length ? `<div class="row" style="margin-top:12px"><button type="button" class="btn" id="addAll" style="flex:0 0 auto" ${ready ? '' : 'disabled'}>Add all ${ready || ''} drafted items</button></div>` : ''}
      <div class="stackgrid">${cards.map(cardHTML).join('')}</div></div>`;
  }
  function cardHTML(c, n) {
    const d = c.draft, locked = !['ready', 'needs'].includes(c.status);
    if (c.status === 'added' || c.status === 'skipped') return `<div class="scard small-card" id="cc-${n}"><img src="${c.preview}" alt=""><p style="margin:0;font-weight:700">${esc(d.title || 'Item')}</p><p class="small muted" style="margin:0">${CARD[c.status]}</p></div>`;
    const f = (k, label, extra = '') => `<div class="field"><label for="c${n}-${k}">${label}</label><input id="c${n}-${k}" type="${/type=/.test(extra) ? 'number' : 'text'}" data-ck="${n}" data-f="${k}" value="${esc(d[k] ?? '')}" ${locked ? 'disabled' : ''} ${extra.replace(/type="[^"]*"\s*/, '')}></div>`;
    return `<div class="scard" id="cc-${n}">
      <div class="row" style="gap:10px;align-items:flex-start"><img src="${c.preview}" alt="" class="sthumb">
        <div style="flex:1 1 160px"><p class="small" style="margin:0;font-weight:700">${locked ? '<span class="spin"></span> ' : ''}${esc(CARD[c.status])}</p>
          ${c.msg ? `<p class="small muted" style="margin:2px 0 0">${esc(c.msg)}</p>` : ''}
          ${d.caution ? `<p class="small" style="margin:4px 0 0;color:var(--terraDk)"><strong>Salli says:</strong> ${esc(d.caution)}</p>` : ''}</div></div>
      ${f('title', 'Title')}
      <div class="row">${f('price', 'Price ($)', 'type="number" min="0" step="0.5" inputmode="decimal"')}${f('size', 'Size')}</div>
      ${d.price_reason ? `<p class="small muted" style="margin:-6px 0 8px">Salli’s tip: ${esc(d.price_reason)}</p>` : ''}
      <div class="row">${f('brand', 'Brand')}
        <div class="field"><label for="c${n}-condition">Condition</label><select id="c${n}-condition" data-ck="${n}" data-f="condition" ${locked ? 'disabled' : ''}>${CONDITIONS.map(x => `<option ${(d.condition || 'Like new') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
      ${f('category', 'Category', 'list="catList"')}
      <div class="field"><label for="c${n}-description">Description</label><textarea id="c${n}-description" data-ck="${n}" data-f="description" rows="2" ${locked ? 'disabled' : ''}>${esc(d.description || '')}</textarea></div>
      <div class="row" style="gap:8px"><button type="button" class="btn" data-cadd="${n}" style="flex:0 0 auto" ${locked ? 'disabled' : ''}>Add it</button>
        <button type="button" class="btn ghost" data-cskip="${n}" style="flex:0 0 auto" ${locked ? 'disabled' : ''}>Skip</button></div></div>`;
  }
  function redraw(n) { const el = document.getElementById('cc-' + n); if (el) el.outerHTML = cardHTML(ST.cards[n], n); const a = document.getElementById('addAll'); const r = ST.cards.filter(c => c.status === 'ready').length; if (a) { a.textContent = `Add all ${r || ''} drafted items`.replace('  ', ' '); a.disabled = !r; } }
  function redrawSnap() { const s = document.getElementById('snap'); if (s) s.innerHTML = snapHTML(); }
  async function redrawItems() { await loadMe(); const el = document.getElementById('myItems'); if (el) el.outerHTML = myItemsHTML(); }

  async function runCards() {
    if (ST.running) return; ST.running = true;
    const worker = async () => {
      for (;;) {
        const n = ST.cards.findIndex(c => c.status === 'queued'); if (n < 0) return;
        const c = ST.cards[n];
        try {
          c.status = 'uploading'; redraw(n);
          const blob = await SS.preparePhoto(c.file);
          c.path = `${ST.user.id}/${ST.landing.sale_id}/${Date.now()}-c${n}.jpg`;
          const up = await sb.storage.from('item-photos').upload(c.path, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) { c.path = null; throw new Error('Photo upload failed: ' + up.error.message); }
          if (ST.salliOff) { c.status = 'needs'; c.msg = ST.salliOff; redraw(n); continue; }
          c.status = 'drafting'; redraw(n);
          const { data, error } = await sb.functions.invoke('salli-draft', { body: { photo_path: c.path } });
          let body = data; if (error) { try { body = await error.context.json(); } catch (_) { body = null; } }
          if (body && body.draft && body.draft.title) { c.draft = { ...body.draft }; c.status = 'ready'; }
          else {
            c.status = 'needs'; if (body && body.draft) { c.draft = { ...body.draft, price: '' }; c.msg = 'Salli wasn’t sure what this is.'; }
            else if (body && (body.error === 'not_configured' || body.error === 'limit')) { ST.salliOff = body.error === 'limit' ? body.message : 'Salli is resting right now, so please fill these in yourself.'; c.msg = ST.salliOff; }
            else c.msg = (body && body.message) || 'Salli couldn’t draft this one.';
          }
        } catch (err) { c.status = 'needs'; c.msg = err.message; if (!c.path) c.failed = true; }
        redraw(n);
      }
    };
    await Promise.all([worker(), worker()]);
    ST.running = false;
    if (ST.cards.some(c => c.status === 'queued')) runCards();
  }
  async function addCard(n, quiet) {
    const c = ST.cards[n], d = c.draft, price = Number(d.price);
    if (c.failed) { c.msg = 'This photo couldn’t be uploaded. Skip it and try again.'; redraw(n); return; }
    if (!String(d.title || '').trim() || d.price === '' || d.price === undefined || !(price >= 0)) { c.msg = 'Add a title and a price first.'; redraw(n); return; }
    c.status = 'adding'; redraw(n);
    const { error } = await sb.from('items').insert({ sale_id: ST.landing.sale_id, contributor_id: ST.me.id, status: 'pending',
      title: String(d.title).trim(), brand: d.brand || null, size: d.size || null, category: d.category || null,
      condition: d.condition || 'Like new', price, description: d.description || null, photo_path: c.path, sort: 1000 + n });
    if (error) { c.status = 'ready'; c.msg = /security|policy/i.test(error.message) ? 'The seller has stopped collecting items, so this one couldn’t be added.' : error.message; redraw(n); return; }
    c.status = 'added'; c.msg = ''; redraw(n);
    if (!quiet) await redrawItems();
  }

  // ---------- events ----------
  main.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id !== 'joinForm') return;
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'One moment…';
    const { error } = await sb.rpc('join_sale', { p_token: token, p_name: e.target.querySelector('#jn').value, p_email: e.target.querySelector('#je').value || null });
    if (error) { ST.err = error.message; return render(); }
    await loadMe(); ST.msg = ''; render();
  });
  main.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'snapFiles' && t.files.length) {
      const room = 50 - ST.cards.length, list = Array.from(t.files).slice(0, Math.max(0, room));
      for (const file of list) ST.cards.push({ file, preview: URL.createObjectURL(file), status: 'queued', draft: {}, msg: '' });
      redrawSnap(); runCards();
    }
  });
  main.addEventListener('input', e => { const t = e.target; if (t.dataset && t.dataset.ck !== undefined) ST.cards[Number(t.dataset.ck)].draft[t.dataset.f] = t.value; });
  main.addEventListener('click', async e => {
    const t = e.target;
    const a = t.closest('[data-cadd]'); if (a) return addCard(Number(a.dataset.cadd));
    const s = t.closest('[data-cskip]'); if (s) { ST.cards[Number(s.dataset.cskip)].status = 'skipped'; return redraw(Number(s.dataset.cskip)); }
    if (t.id === 'addAll') { t.disabled = true; for (let n = 0; n < ST.cards.length; n++) if (ST.cards[n].status === 'ready') await addCard(n, true); await redrawItems(); return; }
    const rm = t.closest('[data-rm]');
    if (rm) {
      if (ST.armed !== rm.dataset.rm) { ST.armed = rm.dataset.rm; return redrawItems(); }
      ST.armed = null; await sb.from('items').delete().eq('id', rm.dataset.rm); return redrawItems();
    }
  });
})();
