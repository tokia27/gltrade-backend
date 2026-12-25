// =====================================================================
// შეკვეთის მიღება და Telegram-ში გაგზავნა
//   1) მოკლე შეტყობინება (მაშინვე)
//   2) PDF ფაილი სრული ინფორმაციით და ფოტოებით (რამდენიმე წამში)
//   PDF თუ ვერ შეიქმნა — იგზავნება ძველებური სია ფოტოებით
// =====================================================================
const { renderOrderPdf, launchBrowser, htmlToPdf, FALLBACK_FONT_CSS } = require('./order-pdf');
const { buildInvoice, invoiceHtml, invoiceXlsx, fileBase } = require('./invoice');
const { nextOrderNumber } = require('./counter');
const discord = require('./discord');

const TG_API = process.env.TELEGRAM_API || 'https://api.telegram.org';

// Telegram HTML-ში < > & სიმბოლოები შეცდომას იწვევს — ვანეიტრალებთ
const h = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n) => (Number(n) || 0).toFixed(2);
const qtyOf = (it) => Number(it.quantity || it.qty || 1);

function tbilisiDate(d = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Tbilisi', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d).map(p => [p.type, p.value]));
    return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
}

async function tg(method, payload) {
    const res = await fetch(`${TG_API}/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, ...payload })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.description || `HTTP ${res.status}`);
    return data;
}

async function tgDocument(buffer, filename, caption, type = 'application/pdf') {
    const form = new FormData();
    form.append('chat_id', process.env.TELEGRAM_CHAT_ID);
    if (caption) { form.append('caption', caption); form.append('parse_mode', 'HTML'); }
    form.append('document', new Blob([buffer], { type }), filename);
    const res = await fetch(`${TG_API}/bot${process.env.TELEGRAM_BOT_TOKEN}/sendDocument`, { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.description || `HTTP ${res.status}`);
    return data;
}

// რუკაზე დასმული პინი -> { lat, lng, link } (მხოლოდ სწორი კოორდინატები)
function pickLocation(o) {
    const src = (o.buyer && typeof o.buyer === 'object') ? o.buyer : o;
    const lat = Number(src.lat), lng = Number(src.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    const la = lat.toFixed(6), ln = lng.toFixed(6);
    return { lat: Number(la), lng: Number(ln), link: `https://www.google.com/maps?q=${la},${ln}` };
}

function normalizeOrder(body) {
    const o = body && typeof body === 'object' ? body : {};
    const cart = Array.isArray(o.cart) ? o.cart : [];
    return {
        orderId: String(o.orderId || ''),
        date: o.date || tbilisiDate(),
        userInfo: o.userInfo || '',
        address: (o.buyer && o.buyer.address) || o.address || '',
        email: o.email || '',
        account: o.account || '',
        buyer: o.buyer && typeof o.buyer === 'object' ? o.buyer : null,
        location: pickLocation(o),
        cart,
        totalSum: o.totalSum != null ? Number(o.totalSum) : cart.reduce((s, it) => s + (Number(it.price) || 0) * qtyOf(it), 0)
    };
}

function summaryText(o) {
    const b = o.buyer;
    const lines = [`🛍️ <b>ახალი შეკვეთა ${h(o.orderId)}</b>`];
    if (o.siteOrderId) lines.push(`<i>საიტის №: ${h(o.siteOrderId)}</i>`);
    lines.push('');
    if (b && b.buyerType === 'company') {
        lines.push(`🏢 <b>იურიდიული პირი:</b> ${h(b.companyName)} · ს/კ ${h(b.companyId)}`);
        if (b.contactName) lines.push(`👤 საკონტაქტო პირი: ${h(b.contactName)}`);
        lines.push(`📞 ${h(b.phone)}`);
    } else if (b && b.buyerType === 'person') {
        lines.push(`👤 <b>ფიზიკური პირი:</b> ${h(b.name)} · პ/ნ ${h(b.personalId)}`);
        lines.push(`📞 ${h(b.phone)}`);
    } else {
        lines.push(`👤 <b>მომხმარებელი:</b> ${h(o.userInfo)}`);
    }
    if (o.email) lines.push(`✉️ ${h(o.email)}`);
    lines.push(`📍 <b>მისამართი:</b> ${h(o.address)}`);
    if (o.location) lines.push(`🗺️ <a href="${o.location.link}">ლოკაცია Google Maps-ზე</a>`);
    lines.push('');
    lines.push(`📦 ${o.cart.length} დასახელება · ${o.cart.reduce((s, it) => s + qtyOf(it), 0)} ერთეული`);
    lines.push(`💰 <b>სულ გადასახდელი: ${money(o.totalSum)} ₾</b>`);
    lines.push('');
    lines.push('📄 სრული ინფორმაცია ფოტოებით — PDF ფაილში ⬇️');
    return lines.join('\n');
}

// სათადარიგო: ძველებური სია ფოტოებით (თუ PDF ვერ შეიქმნა)
async function sendItemsFallback(o) {
    for (let i = 0; i < o.cart.length; i++) {
        const it = o.cart[i];
        const details = [
            it.barcode ? `🏷️ შტრიხკოდი: ${h(it.barcode)}` : '',
            (it.selectedSize || it.size) ? `📏 ზომა: ${h(it.selectedSize || it.size)}` : '',
            (it.selectedColor || it.color) ? `🎨 ფერი: ${h(it.selectedColor || it.color)}` : ''
        ].filter(Boolean);
        const caption = `${i + 1}. <b>${h(it.name)}</b>${details.length ? '\n' + details.join(' | ') : ''}\n🔢 რაოდენობა: <b>${qtyOf(it)} ცალი</b>\n💰 ფასი: <b>${money((Number(it.price) || 0) * qtyOf(it))} ₾</b>`;
        const img = Array.isArray(it.images) ? it.images.find(s => /^https?:\/\//.test(s || '')) : null;
        try {
            if (img) await tg('sendPhoto', { photo: img, caption, parse_mode: 'HTML' });
            else await tg('sendMessage', { text: caption, parse_mode: 'HTML' });
        } catch (e) {
            await tg('sendMessage', { text: caption, parse_mode: 'HTML' });
        }
    }
}

const tgEnabled = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

async function sendPdfTelegram(o, pdf, filename) {
    await tgDocument(pdf, filename, `📄 შეკვეთა <b>${h(o.orderId)}</b> · ${money(o.totalSum)} ₾`);
}

async function handleCheckout(req, res) {
    const o = normalizeOrder(req.body);
    if (!o.orderId || o.cart.length === 0) {
        return res.status(400).json({ success: false, message: 'შეკვეთა ცარიელია' });
    }
    const useTg = tgEnabled(), useDc = discord.enabled();
    // შეკვეთის რიგითი ნომერი (261225-001) — პარალელურად, მომხმარებელს არ აყოვნებს
    const numberPromise = nextOrderNumber();
    // ნომერი თუ GitHub-იდან ვერ მოვიდა 7 წამში — მაინც ვაგრძელებთ საიტის ნომრით
    const num = await Promise.race([numberPromise, new Promise(res => setTimeout(() => res(null), 7000))]);
    if (num) { o.siteOrderId = o.orderId; o.orderId = num.code; }
    if (!useTg && !useDc) {
        console.error('❌ არც Telegram და არც Discord არ არის მითითებული');
        return res.status(500).json({ success: false, message: 'შეკვეთის მიღება დროებით ვერ ხერხდება' });
    }

    // 1) მოკლე შეტყობინება — საკმარისია ერთ-ერთში მაინც გაიგზავნოს
    const results = await Promise.allSettled([
        useTg ? tg('sendMessage', { text: summaryText(o), parse_mode: 'HTML' }) : Promise.reject(new Error('off')),
        useDc ? discord.sendSummary(o) : Promise.reject(new Error('off'))
    ]);
    const tgOk = useTg && results[0].status === 'fulfilled';
    const dcOk = useDc && results[1].status === 'fulfilled';
    if (useTg && !tgOk) console.error('❌ Telegram Error:', results[0].reason.message);
    if (useDc && !dcOk) console.error('❌ Discord Error:', results[1].reason.message);
    if (!tgOk && !dcOk) {
        return res.status(500).json({ success: false, message: 'შეკვეთა ვერ გაიგზავნა, სცადეთ თავიდან' });
    }

    // რუკის პინი — Telegram-ში ცალკე ლოკაციად (Discord-ში ბმული უკვე შეტყობინებაშია)
    if (tgOk && o.location) {
        try { await tg('sendLocation', { latitude: o.location.lat, longitude: o.location.lng }); }
        catch (e) { console.error('⚠️ ლოკაცია ვერ გაიგზავნა:', e.message); }
    }

    // მომხმარებელს პასუხი მაშინვე მიდის — PDF-ს ლოდინი არ სჭირდება
    res.status(200).json({ success: true, message: 'შეკვეთა გაიგზავნა!' });

    // 2) ფაილები ფონურ რეჟიმში: შეკვეთის PDF + ინვოისი (PDF და Excel)
    const started = Date.now();
    const n2 = num || await numberPromise;
    const base = fileBase(n2, o);
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    let pdf = null, invPdf = null, invXlsx = null, inv = null;
    try { inv = buildInvoice(o, n2); } catch (e) { console.error('⚠️ ინვოისის მონაცემები ვერ შედგა:', e.message); }
    let browser = null;
    try {
        browser = await launchBrowser();
        try { pdf = await renderOrderPdf(o, browser); }
        catch (err) { console.error('⚠️ შეკვეთის PDF ვერ შეიქმნა:', err.message); }
        if (inv) {
            try { invPdf = await htmlToPdf(browser, invoiceHtml(inv, FALLBACK_FONT_CSS), { margin: { top: '9mm', bottom: '10mm' } }); }
            catch (err) { console.error('⚠️ ინვოისის PDF ვერ შეიქმნა:', err.message); }
        }
    } catch (err) {
        console.error('⚠️ ბრაუზერი ვერ გაეშვა:', err.message);
    } finally {
        if (browser) await browser.close().catch(() => {});
    }
    if (inv) {
        try { invXlsx = await invoiceXlsx(inv); }
        catch (err) { console.error('⚠️ ინვოისის Excel ვერ შეიქმნა:', err.message); }
    }
    const orderName = `${base}.pdf`;
    const invoiceFiles = [
        invPdf && { buffer: invPdf, name: `${base} ინვოისი.pdf`, type: 'application/pdf' },
        invXlsx && { buffer: invXlsx, name: `${base} ინვოისი.xlsx`, type: XLSX }
    ].filter(Boolean);
    const invCaption = inv ? `🧾 ინვოისი ${inv.number} · ${money(inv.total)} ₾` : '';

    if (tgOk) {
        try {
            if (!pdf) throw new Error('no pdf');
            await sendPdfTelegram(o, pdf, orderName);
            console.log(`✅ PDF → Telegram (${n2.code}, ${Math.round(pdf.length / 1024)} KB, ${Date.now() - started} ms)`);
        } catch (err) {
            if (pdf) console.error('⚠️ PDF Telegram-ში ვერ გაიგზავნა:', err.message);
            try {
                await tg('sendMessage', { text: `⚠️ შეკვეთა ${h(o.orderId)}: PDF ვერ გაიგზავნა, პროდუქცია ქვემოთაა:`, parse_mode: 'HTML' });
                await sendItemsFallback(o);
            } catch (e2) { console.error('❌ Telegram სათადარიგო გაგზავნაც ვერ მოხერხდა:', e2.message); }
        }
        for (const [k, f] of invoiceFiles.entries()) {
            try { await tgDocument(f.buffer, f.name, k === invoiceFiles.length - 1 ? h(invCaption) : '', f.type); }
            catch (err) { console.error(`⚠️ ${f.name} Telegram-ში ვერ გაიგზავნა:`, err.message); }
        }
    }
    if (dcOk) {
        try {
            await discord.sendPdf(o, pdf, orderName);
            console.log(`✅ PDF → Discord (${n2.code})`);
        } catch (err) {
            console.error('⚠️ PDF Discord-ში ვერ გაიგზავნა:', err.message);
            try { await discord.sendItems(o, 'PDF ვერ გაიგზავნა'); }
            catch (e2) { console.error('❌ Discord სათადარიგო გაგზავნაც ვერ მოხერხდა:', e2.message); }
        }
        if (invoiceFiles.length) {
            try { await discord.sendFiles(discord.md(invCaption), invoiceFiles); }
            catch (err) { console.error('⚠️ ინვოისი Discord-ში ვერ გაიგზავნა:', err.message); }
        }
    }
    if (!invoiceFiles.length) console.error(`❌ ინვოისი ვერ შეიქმნა (${n2.code})`);
}

module.exports = { handleCheckout, normalizeOrder, pickLocation, summaryText, tbilisiDate };
