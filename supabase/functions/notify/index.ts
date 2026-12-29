// Savvy Salli — email notifications
// Called by database triggers (via pg_net) with { type, id }:
//   claim        → buyer receipt + seller alert (+ quiet copy to Savvy Salli)
//   sale_live    → heads-up to the cause contact
//   sale_closed  → after-sale summary to the cause contact and the seller
//   cancel       → tells the seller (and buyer) that a claim was cancelled
//   contributor  → tells the seller someone joined; sends the helper a come-back link
// Each email is sent at most once (tracked with *_notified_at columns).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SITE = "https://www.savvysalli.com";
const SHOP = "askSavvysalli@gmail.com";
const FROM = Deno.env.get("EMAIL_FROM") ?? "Savvy Salli <salli@savvysalli.com>";
const RESEND_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
  );
const money = (n: unknown) => "$" + Number(n ?? 0).toFixed(2);
const fmtDate = (d: string | null) =>
  d
    ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", {
      weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
    })
    : "";
const same = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

function layout(title: string, inner: string) {
  return `<!doctype html><html><body style="margin:0;background:#f6f0e4;font-family:Georgia,'Times New Roman',serif;color:#3b3a36">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
  <div style="text-align:center;margin-bottom:16px">
    <img src="${SITE}/img/logo.jpg" alt="Savvy Salli" width="96" style="border-radius:50%">
  </div>
  <div style="background:#fffdf8;border:1px solid #e6dccb;border-radius:14px;padding:24px">
    <h1 style="font-size:22px;margin:0 0 14px;color:#b5603f">${title}</h1>
    ${inner}
  </div>
  <p style="text-align:center;font-size:12px;color:#8a8478;margin:16px 0 0">
    Savvy Salli · Help your wallet. Your community. Your planet.<br>
    <a href="${SITE}" style="color:#7d9a7e">www.savvysalli.com</a> · Questions? Reply to this email.
  </p>
</div></body></html>`;
}

function itemTable(items: { title: string; price: number }[]) {
  const rows = items.map((i) =>
    `<tr><td style="padding:6px 0;border-bottom:1px solid #eee5d6">${esc(i.title)}</td>
     <td style="padding:6px 0;border-bottom:1px solid #eee5d6;text-align:right">${money(i.price)}</td></tr>`
  ).join("");
  return `<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}</table>`;
}

async function send(msg: {
  to: string | string[]; subject: string; html: string; bcc?: string[]; reply_to?: string;
}) {
  if (!RESEND_KEY) throw new Error("RESEND_API_KEY is not set yet");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, reply_to: msg.reply_to ?? SHOP, ...msg }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
}

async function sellerEmail(id: string) {
  const { data } = await db.auth.admin.getUserById(id);
  return data?.user?.email ?? null;
}

async function loadSale(id: string) {
  const { data, error } = await db.from("sales")
    .select("id,slug,title,town,kind,shop_closes,pickup_date,pickup_window,give_pct,status,seller_id,cause_id,live_notified_at,summary_notified_at,causes(name,venmo)")
    .eq("id", id).single();
  if (error) throw error;
  return data as any;
}

const hello = (c: { contact_name?: string | null } | null) => {
  const first = (c?.contact_name ?? "").trim().split(/\s+/)[0];
  return first ? `<p style="font-size:15px;margin:0 0 10px">Hi ${esc(first)},</p>` : "";
};

async function causeContact(causeId: string | null): Promise<{ email: string; contact_name: string | null } | null> {
  if (!causeId) return null;
  const { data } = await db.from("cause_contacts").select("email,contact_name").eq("cause_id", causeId).maybeSingle();
  return data ?? null;
}

// ---------- claim ----------
async function onClaim(id: string) {
  // Lock in "notified" first so two calls can never double-send
  const { data: claim } = await db.from("claims")
    .update({ notified_at: new Date().toISOString() })
    .eq("id", id).is("notified_at", null)
    .select("id,sale_id,order_code,buyer_first_name,buyer_email,total,pay_method,cancel_token")
    .maybeSingle();
  if (!claim) return "already sent";
  const cash = claim.pay_method === "cash";
  try {
    const sale = await loadSale(claim.sale_id);
    const { data: rows } = await db.from("claim_items").select("items(title,price)").eq("claim_id", id);
    const items = (rows ?? []).map((r: any) => r.items).filter(Boolean);
    const cause = sale.causes?.name ?? "the cause";
    const venmo = sale.causes?.venmo as string | undefined;
    const give = Number(claim.total) * sale.give_pct / 100;
    const saleUrl = `${SITE}/sale/?s=${encodeURIComponent(sale.slug)}`;

    const payLine = cash
      ? `Bring <strong>${money(claim.total)}</strong> in cash to pickup. Exact change is a big help! The seller passes ${sale.give_pct === 100 ? "it all" : `${sale.give_pct}%`} along to ${esc(cause)}.`
      : venmo
      ? `Venmo <strong>${money(claim.total)}</strong> to <strong>${esc(venmo)}</strong> with the note <strong>“Savvy Salli ${esc(claim.order_code)}”</strong>.
         <br><a href="https://venmo.com/u/${encodeURIComponent(venmo.replace(/^@/, ""))}" style="color:#7d9a7e">Open Venmo</a>`
      : `Pay <strong>${money(claim.total)}</strong> as the seller directs.`;

    await send({
      to: claim.buyer_email,
      subject: `You claimed it! Order ${claim.order_code} · ${sale.title}`,
      html: layout(`Thanks, ${esc(claim.buyer_first_name)}! Your items are held.`, `
        <p style="font-size:15px;margin:0 0 12px">Order <strong>${esc(claim.order_code)}</strong> from
          <a href="${saleUrl}" style="color:#7d9a7e">${esc(sale.title)}</a> in ${esc(sale.town)}.</p>
        ${itemTable(items)}
        <p style="font-size:17px;margin:12px 0"><strong>Total: ${money(claim.total)}</strong>
          · ${money(give)} goes to ${esc(cause)} (${sale.give_pct}%).</p>
        <h2 style="font-size:16px;margin:18px 0 6px">What happens next</h2>
        <ol style="font-size:15px;padding-left:20px;margin:0">
          <li style="margin-bottom:6px">${payLine}</li>
          <li style="margin-bottom:6px">Watch your email: the seller will send the pickup address before ${fmtDate(sale.pickup_date)}.</li>
          <li>Pick up on <strong>${fmtDate(sale.pickup_date)}, ${esc(sale.pickup_window)}</strong>. Bring your order number.</li>
        </ol>
        <p style="font-size:14px;margin:16px 0 0;color:#5c5140">Changed your mind? <a href="${SITE}/cancel/?t=${claim.cancel_token}" style="color:#b5603f">Cancel this claim</a>
          so someone else can enjoy it. You can cancel any time before you pay.</p>
        <p style="font-size:13px;margin:8px 0 0;color:#8a8478">All paid sales are final, since payments go straight to the cause.</p>`),
    });

    const seller = await sellerEmail(sale.seller_id);
    const sellerHtml = layout(`New claim: ${esc(claim.order_code)}`, `
      <p style="font-size:15px;margin:0 0 12px"><strong>${esc(claim.buyer_first_name)}</strong>
        (<a href="mailto:${esc(claim.buyer_email)}" style="color:#7d9a7e">${esc(claim.buyer_email)}</a>)
        claimed from <strong>${esc(sale.title)}</strong>:</p>
      ${itemTable(items)}
      <p style="font-size:16px;margin:12px 0"><strong>Total: ${money(claim.total)}</strong> · ${money(give)} to ${esc(cause)}
        · <strong>${cash ? "Paying cash at pickup" : "Paying by Venmo"}</strong></p>
      <p style="font-size:15px;margin:0">${cash ? "Collect the cash at pickup, then tick <em>Paid</em>" : "When their Venmo comes through, tick <em>Paid</em>"} in your
        <a href="${SITE}/seller" style="color:#7d9a7e">dashboard</a>. Remember to email them the pickup address before ${fmtDate(sale.pickup_date)}.</p>`);
    if (seller) {
      await send({
        to: seller, reply_to: claim.buyer_email,
        subject: `New claim ${claim.order_code} · ${claim.buyer_first_name} · ${money(claim.total)}${cash ? " (cash)" : ""}`,
        html: sellerHtml,
        bcc: same(seller, SHOP) ? undefined : [SHOP],
      });
    } else {
      await send({ to: SHOP, subject: `New claim ${claim.order_code} (no seller email found)`, html: sellerHtml });
    }
    return "sent";
  } catch (e) {
    await db.from("claims").update({ notified_at: null }).eq("id", id); // allow a retry
    throw e;
  }
}

// ---------- sale goes live ----------
async function onSaleLive(id: string) {
  const { data: cur } = await db.from("sales").select("status").eq("id", id).maybeSingle();
  if (cur?.status !== "live") return "sale not live";
  const { data: locked } = await db.from("sales")
    .update({ live_notified_at: new Date().toISOString() })
    .eq("id", id).is("live_notified_at", null).select("id").maybeSingle();
  if (!locked) return "already sent";
  try {
    const sale = await loadSale(id);
    const contact = await causeContact(sale.cause_id);
    if (!contact) return "no cause contact";
    const to = contact.email;
    const cause = sale.causes?.name ?? "your organization";
    const venmo = sale.causes?.venmo as string | undefined;
    await send({
      to, bcc: [SHOP],
      subject: `A Savvy Salli yard sale is raising money for ${cause}`,
      html: layout(`Good news for ${esc(cause)}!`, `${hello(contact)}
        <p style="font-size:15px">A neighbor in ${esc(sale.town)} is decluttering with Savvy Salli and has chosen
          <strong>${esc(cause)}</strong> to receive <strong>${sale.give_pct}%</strong> of their yard sale.</p>
        <p style="font-size:15px"><a href="${SITE}/sale/?s=${encodeURIComponent(sale.slug)}" style="color:#7d9a7e"><strong>${esc(sale.title)}</strong></a><br>
          Shopping open until ${fmtDate(sale.shop_closes)} · Pickup ${fmtDate(sale.pickup_date)}, ${esc(sale.pickup_window)}</p>
        ${venmo ? `<p style="font-size:15px">Buyers will Venmo <strong>${esc(venmo)}</strong> directly, with notes that start
          “Savvy Salli SS-…”, so you can spot them.</p>` : ""}
        <p style="font-size:15px">After pickup day we'll send you a short summary of what was raised.
          There's nothing you need to do, but sharing the sale link with your families is a big help!</p>
        <p style="font-size:14px;color:#8a8478">If you'd rather not be featured, just reply to this email and we'll take your name off.</p>`),
    });
    return "sent";
  } catch (e) {
    await db.from("sales").update({ live_notified_at: null }).eq("id", id);
    throw e;
  }
}

// ---------- sale closed: summary ----------
async function onSaleClosed(id: string) {
  const { data: cur } = await db.from("sales").select("status").eq("id", id).maybeSingle();
  if (cur?.status !== "closed") return "sale not closed";
  const { data: locked } = await db.from("sales")
    .update({ summary_notified_at: new Date().toISOString() })
    .eq("id", id).is("summary_notified_at", null).select("id").maybeSingle();
  if (!locked) return "already sent";
  try {
    const sale = await loadSale(id);
    const { data: claims } = await db.from("claims").select("total,paid,pay_method").eq("sale_id", id).eq("status", "active");
    const all = claims ?? [];
    const cashPaid = all.filter((c: any) => c.paid && c.pay_method === "cash").reduce((t: number, c: any) => t + Number(c.total), 0);
    const claimed = all.reduce((t: number, c: any) => t + Number(c.total), 0);
    const paid = all.filter((c: any) => c.paid).reduce((t: number, c: any) => t + Number(c.total), 0);
    const pct = sale.give_pct / 100;
    const cause = sale.causes?.name ?? "the cause";
    const inner = `
      <p style="font-size:15px"><strong>${esc(sale.title)}</strong> in ${esc(sale.town)} has wrapped up.</p>
      <table style="width:100%;border-collapse:collapse;font-size:15px">
        <tr><td style="padding:6px 0">Orders</td><td style="text-align:right">${all.length}</td></tr>
        <tr><td style="padding:6px 0">Total claimed</td><td style="text-align:right">${money(claimed)}</td></tr>
        <tr><td style="padding:6px 0">Marked paid by the seller</td><td style="text-align:right">${money(paid)}</td></tr>
        <tr><td style="padding:6px 0"><strong>For ${esc(cause)} (${sale.give_pct}%)</strong></td>
            <td style="text-align:right"><strong>${money(paid * pct)}</strong></td></tr>
        ${cashPaid > 0 ? `<tr><td style="padding:6px 0;color:#8a8478">…of which collected in cash by the seller, to pass along</td>
            <td style="text-align:right;color:#8a8478">${money(cashPaid * pct)}</td></tr>` : ""}
      </table>
      <p style="font-size:15px">Thank you for being part of a savvier, greener community!</p>`;
    const contact = await causeContact(sale.cause_id);
    const to = contact?.email ?? null;
    if (to) {
      await send({ to, bcc: [SHOP], subject: `Your Savvy Salli summary: ${money(paid * pct)} for ${cause}`, html: layout(`The sale is done. Here's what it raised.`, hello(contact) + inner) });
    }
    const seller = await sellerEmail(sale.seller_id);
    if (seller && !same(seller, to)) {
      await send({ to: seller, subject: `Sale summary: ${sale.title}`, html: layout(`Nice work, decluttering champ!`, inner) });
    }
    return "sent";
  } catch (e) {
    await db.from("sales").update({ summary_notified_at: null }).eq("id", id);
    throw e;
  }
}

// ---------- claim cancelled ----------
async function onCancel(id: string) {
  const { data: c } = await db.from("claims")
    .select("id,sale_id,order_code,buyer_first_name,buyer_email,total,status,cancelled_by,items_snapshot")
    .eq("id", id).maybeSingle();
  if (!c || c.status !== "cancelled") return "not cancelled";
  const sale = await loadSale(c.sale_id);
  const items = (c.items_snapshot ?? []) as { title: string; price: number }[];
  const seller = await sellerEmail(sale.seller_id);
  const byBuyer = c.cancelled_by === "buyer";
  if (seller) {
    await send({
      to: seller, reply_to: c.buyer_email,
      subject: `Cancelled: ${c.order_code} · ${c.buyer_first_name}`,
      html: layout(`${esc(c.order_code)} was cancelled`, `
        <p style="font-size:15px;margin:0 0 12px">${byBuyer ? `<strong>${esc(c.buyer_first_name)}</strong> cancelled their claim` : "You cancelled this claim"}
          on <strong>${esc(sale.title)}</strong>. These items are back up for grabs:</p>
        ${itemTable(items)}
        <p style="font-size:15px;margin:12px 0 0"><a href="${SITE}/sale/?s=${encodeURIComponent(sale.slug)}" style="color:#7d9a7e">See your sale</a></p>`),
    });
  }
  await send({
    to: c.buyer_email,
    subject: `Your claim ${c.order_code} is cancelled`,
    html: layout(`Your claim is cancelled`, `
      <p style="font-size:15px;margin:0 0 12px">Hi ${esc(c.buyer_first_name)}, order <strong>${esc(c.order_code)}</strong> from
        ${esc(sale.title)} is cancelled${byBuyer ? "" : " by the seller"}, and nothing is owed.</p>
      ${itemTable(items)}
      <p style="font-size:15px;margin:12px 0 0">Still looking? <a href="${SITE}/sale/?s=${encodeURIComponent(sale.slug)}" style="color:#7d9a7e">Browse the sale</a>.</p>`),
  });
  return "sent";
}

// ---------- someone joined as a contributor ----------
async function onContributor(id: string) {
  const { data: c } = await db.from("contributors").select("id,sale_id,first_name,email,return_key").eq("id", id).maybeSingle();
  if (!c) return "no contributor";
  const sale = await loadSale(c.sale_id);
  const { data: inv } = await db.from("sale_invites").select("token").eq("sale_id", c.sale_id).maybeSingle();
  const seller = await sellerEmail(sale.seller_id);
  if (seller) {
    await send({
      to: seller,
      subject: `${c.first_name} is helping with ${sale.title}`,
      html: layout(`${esc(c.first_name)} joined your sale 🎉`, `
        <p style="font-size:15px;margin:0 0 12px"><strong>${esc(c.first_name)}</strong>${c.email ? ` (${esc(c.email)})` : ""} opened your “Contribute items” link
          for <strong>${esc(sale.title)}</strong>.</p>
        <p style="font-size:15px;margin:0 0 12px">Anything they add waits in <strong>Waiting for your OK</strong> on your Items tab. Nothing goes public until you approve it.</p>
        <p style="font-size:15px;margin:0"><a href="${SITE}/seller" style="color:#7d9a7e">Open your dashboard</a></p>`),
    });
  }
  if (c.email && inv) {
    const back = `${SITE}/contribute/?t=${inv.token}&c=${c.id}&k=${c.return_key}`;
    await send({
      to: c.email,
      subject: `Thanks for helping with ${sale.title}!`,
      html: layout(`Thanks for helping, ${esc(c.first_name)}!`, `
        <p style="font-size:15px;margin:0 0 12px">You’re adding items to <strong>${esc(sale.title)}</strong>${sale.causes?.name ? `, which supports <strong>${esc(sale.causes.name)}</strong>` : ""}.
          The seller checks everything before it goes up for sale.</p>
        <p style="font-size:15px;margin:0 0 16px">Use this button any time to add more or see your items, on any phone or computer:</p>
        <p style="margin:0 0 16px"><a href="${back}" style="display:inline-block;background:#4E6229;color:#FFF9EC;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">Add or see my items</a></p>
        <p style="font-size:13px;color:#8a8478;margin:0">This link is just for you, so please don’t share it.</p>`),
    });
  }
  return "sent";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  try {
    const { type, id } = await req.json();
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("bad id", { status: 400 });
    const result = type === "claim" ? await onClaim(id)
      : type === "sale_live" ? await onSaleLive(id)
      : type === "sale_closed" ? await onSaleClosed(id)
      : type === "cancel" ? await onCancel(id)
      : type === "contributor" ? await onContributor(id)
      : "unknown type";
    console.log(type, id, result);
    return Response.json({ result });
  } catch (e) {
    console.error(e);
    return Response.json({ error: String(e) }, { status: 500 });
  }
});
