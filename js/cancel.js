// Cancel a claim from the private link in the buyer's receipt email
(async function () {
  const { esc, money } = SS;
  const main = document.getElementById('main');
  const token = new URLSearchParams(location.search).get('t') || '';
  const box = inner => `<div class="wrap" style="max-width:640px;padding-block:40px 56px"><div class="note" style="padding:28px;border-radius:22px">${inner}</div></div>`;
  const list = items => `<ul style="margin:12px 0 16px;padding-left:20px">${(items || []).map(i => `<li>${esc(i.title)}${i.size ? ' · ' + esc(i.size) : ''} · ${money(i.price)}</li>`).join('')}</ul>`;
  const saleLink = c => `<a href="/sale/?s=${encodeURIComponent(c.sale_slug)}">${esc(c.sale_title)}</a>`;

  if (!/^[0-9a-f-]{36}$/i.test(token)) { main.innerHTML = box('<h1 style="font-size:28px">That link doesn’t look right</h1><p class="muted">Please use the “Cancel this claim” link in your receipt email.</p>'); return; }

  async function show(note) {
    const { data, error } = await sb.rpc('claim_by_token', { p_token: token });
    const c = Array.isArray(data) ? data[0] : data;
    if (error || !c) { main.innerHTML = box('<h1 style="font-size:28px">We couldn’t find that claim</h1><p class="muted">Please use the link in your receipt email, or write to ' + esc(SS_CONFIG.shopEmail) + '.</p>'); return; }
    if (c.status === 'cancelled') {
      main.innerHTML = box(`<h1 style="font-size:28px;margin-bottom:6px">${note ? 'Done! ' : ''}Order ${esc(c.order_code)} is cancelled</h1>
        <p class="muted" style="margin:0">Nothing is owed. These are back up for grabs at ${saleLink(c)}:</p>${list(c.items)}
        <a class="btn" href="/sale/?s=${encodeURIComponent(c.sale_slug)}">Back to the sale</a>`);
      return;
    }
    if (!c.can_cancel) {
      main.innerHTML = box(`<h1 style="font-size:28px;margin-bottom:6px">Order ${esc(c.order_code)}</h1>${list(c.items)}
        <p style="margin:0 0 8px">${c.paid ? 'This order is marked <strong>paid</strong>. All paid sales are final, since payments go straight to the cause.' : 'This sale has wrapped up, so this claim can’t be cancelled online.'}</p>
        <p class="small muted" style="margin:0">Questions? Email ${esc(SS_CONFIG.shopEmail)}.</p>`);
      return;
    }
    main.innerHTML = box(`<h1 style="font-size:28px;margin-bottom:6px">Cancel order ${esc(c.order_code)}?</h1>
      <p class="muted" style="margin:0">Hi ${esc(c.first_name)}! This is your claim from ${saleLink(c)}:</p>${list(c.items)}
      <p style="margin:0 0 16px"><strong>Total: ${money(c.total)}</strong> · ${c.pay_method === 'cash' ? 'Cash at pickup' : 'Venmo'}</p>
      ${c.pay_method === 'cash' ? '' : '<p class="small muted" style="margin:0 0 16px">Please don’t cancel if you’ve already sent your Venmo payment. Paid sales are final.</p>'}
      <p id="err" class="error" role="alert" style="display:none"></p>
      <div class="row" style="gap:10px">
        <button type="button" class="btn terra" id="yes" style="flex:0 0 auto">Yes, cancel my claim</button>
        <a class="btn ghost" href="/sale/?s=${encodeURIComponent(c.sale_slug)}" style="flex:0 0 auto">Keep it</a>
      </div>`);
    document.getElementById('yes').addEventListener('click', async e => {
      e.target.disabled = true; e.target.textContent = 'Cancelling…';
      const r = await sb.rpc('cancel_claim', { p_token: token });
      if (r.error) { const m = document.getElementById('err'); m.textContent = r.error.message; m.style.display = ''; e.target.disabled = false; e.target.textContent = 'Yes, cancel my claim'; return; }
      show(true);
    });
  }
  show(false);
})();
