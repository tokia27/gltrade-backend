// =====================================================================
// შეკვეთის გაგზავნა Discord-ში (Webhook-ით)
//   ჩაირთვება მხოლოდ მაშინ, როცა DISCORD_WEBHOOK_URL არის მითითებული
// =====================================================================

const money = (n) => (Number(n) || 0).toFixed(2);
const qtyOf = (it) => Number(it.quantity || it.qty || 1);

// Discord-ის markdown სიმბოლოები ტექსტში — ვანეიტრალებთ
const md = (s) => String(s == null ? '' : s).replace(/([\\*_~`|>#\[\]()-])/g, '\\$1').replace(/@/g, '@\u200b');

// ბმული — ზედმეტი გამოტოვებებისა და ბრჭყალების გარეშე
const hookUrl = () => String(process.env.DISCORD_WEBHOOK_URL || '').trim().replace(/^["'<]+|["'>]+$/g, '').split('?')[0];
const enabled = () => /^https:\/\/((ptb|canary)\.)?(discord\.com|discordapp\.com)\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+$/.test(hookUrl());

// სერვერის გაშვებისას ლოგში ჩანს, ჩართულია თუ არა Discord
if (process.env.DISCORD_WEBHOOK_URL == null) console.log('ℹ️ Discord: DISCORD_WEBHOOK_URL არ არის მითითებული');
else console.log(enabled() ? '✅ Discord: ჩართულია' : '⚠️ Discord: DISCORD_WEBHOOK_URL არასწორი ფორმატისაა');

async function post(body, file) {
    const url = hookUrl() + '?wait=true';
    const payload = { username: 'GLTrade შეკვეთები', allowed_mentions: { parse: [] }, ...body };
    let res;
    const files = file ? (Array.isArray(file) ? file : [file]) : [];
    if (files.length) {
        const form = new FormData();
        form.append('payload_json', JSON.stringify(payload));
        files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.buffer], { type: f.type || 'application/pdf' }), f.name));
        res = await fetch(url, { method: 'POST', body: form });
    } else {
        res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    }
    if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw new Error(`Discord HTTP ${res.status} ${t.slice(0, 200)}`);
    }
}

function summaryEmbed(o) {
    const b = o.buyer;
    const lines = [];
    if (b && b.buyerType === 'company') {
        lines.push(`🏢 **იურიდიული პირი:** ${md(b.companyName)} · ს/კ ${md(b.companyId)}`);
        if (b.contactName) lines.push(`👤 საკონტაქტო პირი: ${md(b.contactName)}`);
        lines.push(`📞 ${md(b.phone)}`);
    } else if (b && b.buyerType === 'person') {
        lines.push(`👤 **ფიზიკური პირი:** ${md(b.name)} · პ/ნ ${md(b.personalId)}`);
        lines.push(`📞 ${md(b.phone)}`);
    } else {
        lines.push(`👤 **მომხმარებელი:** ${md(o.userInfo)}`);
    }
    if (o.email) lines.push(`✉️ ${md(o.email)}`);
    lines.push(`📍 **მისამართი:** ${md(o.address)}`);
    lines.push('');
    lines.push(`📦 ${o.cart.length} დასახელება · ${o.cart.reduce((s, it) => s + qtyOf(it), 0)} ერთეული`);
    lines.push(`💰 **სულ: ${money(o.totalSum)} ₾**`);
    lines.push('');
    lines.push('👀 — ვიღებ  ·  ✅ — მიტანილია  ·  კითხვები: #შეკვეთის-კითხვები');
    return {
        title: `🛍️ ახალი შეკვეთა ${String(o.orderId).slice(0, 200)}`,
        description: lines.join('\n').slice(0, 4000),
        color: 0xD9480F,
        ...(o.location ? {
            url: o.location.link,
            fields: [{ name: '📍 მიტანის ლოკაცია', value: `**[🗺️ რუკაზე გახსნა](${o.location.link})**\n${o.location.lat}, ${o.location.lng}` }]
        } : {}),
        footer: { text: [o.siteOrderId ? `საიტის №: ${o.siteOrderId}` : '', o.date ? String(o.date) : ''].filter(Boolean).join(' · ') }
    };
}

// PDF ვერ შეიქმნა ან ძალიან დიდია — პროდუქციის სია ტექსტად
function itemsText(o) {
    const rows = o.cart.map((it, i) => {
        const extra = [it.barcode && `კოდი ${md(it.barcode)}`, (it.selectedSize || it.size) && `ზომა ${md(it.selectedSize || it.size)}`, (it.selectedColor || it.color) && `ფერი ${md(it.selectedColor || it.color)}`].filter(Boolean).join(' · ');
        return `${i + 1}. **${md(it.name)}** — ${qtyOf(it)} ც. — ${money((Number(it.price) || 0) * qtyOf(it))} ₾${extra ? `\n   ${extra}` : ''}`;
    });
    const chunks = [];
    let cur = '';
    for (const r of rows) {
        if ((cur + '\n' + r).length > 1900) { chunks.push(cur); cur = r; } else cur = cur ? cur + '\n' + r : r;
    }
    if (cur) chunks.push(cur);
    return chunks;
}

// როლი, რომელსაც ყოველ შეკვეთაზე ვახსენებთ (წითელი ნიშანი + ტელეფონზე შეტყობინება)
// Render → Environment → DISCORD_ORDER_ROLE_ID = როლის ID (Discord-ში: Copy Role ID)
const roleId = () => { const v = String(process.env.DISCORD_ORDER_ROLE_ID || '').trim(); return /^\d{5,25}$/.test(v) ? v : ''; };

async function sendSummary(o) {
    const id = roleId();
    // ტექსტი ცალკეა, რომ შეტყობინებაში (ტელეფონზეც) ჩანდეს — მარტო ბარათს Discord ცუდად აჩვენებს
    const content = `${id ? `<@&${id}> ` : ''}🛍️ **ახალი შეკვეთა ${md(o.orderId)}** · ${money(o.totalSum)} ₾`;
    await post({ content, embeds: [summaryEmbed(o)], allowed_mentions: { parse: [], roles: id ? [id] : [] } });
}

// files: [{ buffer, name, type }] — Discord-ის ზღვარი სერვერის ბუსტის გარეშე 10 MB
const LIMIT = 9.5 * 1024 * 1024;
async function sendFiles(content, files) {
    const ok = files.filter(f => f && f.buffer && f.buffer.length < LIMIT);
    if (!ok.length) return false;
    await post({ content }, ok);
    return ok.length === files.length;
}

async function sendPdf(o, pdf, filename) {
    if (pdf && await sendFiles(`📄 შეკვეთა **${md(o.orderId)}** · ${money(o.totalSum)} ₾`, [{ buffer: pdf, name: filename }])) return;
    await sendItems(o, pdf ? 'PDF ძალიან დიდია Discord-ისთვის' : 'PDF ვერ შეიქმნა');
}

async function sendItems(o, reason) {
    await post({ content: `⚠️ შეკვეთა **${md(o.orderId)}**: ${reason}, პროდუქცია ქვემოთაა:` });
    for (const c of itemsText(o)) await post({ content: c });
}

module.exports = { enabled, sendSummary, sendPdf, sendFiles, sendItems, md };
