// =====================================================================
// ინვოისი შეკვეთიდან: PDF (HTML შაბლონით) და Excel (.xlsx)
//   ფორმა მიჰყვება GL NOTE-ის ინვოისის ნიმუშს
// =====================================================================
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

// გამყიდველის მონაცემები — საჭიროების შემთხვევაში აქ შეცვალეთ
const INVOICE_SELLER = {
    name: 'შპს გლ ნოუთ',
    taxId: '400480902',
    phone: '597 77 98 30',
    director: 'შპს გლ ნოუთ დირექტორი - გიორგი გოტიაშვილი',
    thanks: 'მადლობა თანამშრომლობისთვის • GL NOTE',
    signature: 'გ.გოტიაშვილი',
    banks: [
        ['საქართველოს ბანკი', 'GE03BG0000000613125631'],
        ['თიბისი ბანკი', 'GE69TB7874536020100009']
    ],
    vatRate: 18,
    deliveryTbilisi: '1 დღე',
    deliveryRegions: 'შეთანხმებით'
};

const asset = (f) => { try { return fs.readFileSync(path.join(__dirname, 'assets', f)); } catch (e) { return null; } };
const LOGO = asset('logo.jpg');

// ნამდვილი ხელმოწერა (არასავალდებულო): საჯარო GitHub-ზე არ ინახება.
// Render → Environment → Secret Files → signature.png (გამჭვირვალე ფონით PNG)
// თუ ფაილი არ არის — იწერება INVOICE_SELLER.signature ტექსტად
const SIGNATURE = (() => {
    for (const p of [process.env.SIGNATURE_PATH, '/etc/secrets/signature.png', path.join(__dirname, 'signature.png')]) {
        try {
            if (!p) continue;
            let b = fs.readFileSync(p);
            // Render-ის Secret File მხოლოდ ტექსტს იღებს — სურათი იქ base64 ტექსტადაა ჩასმული
            if (b.slice(0, 4).toString('hex') !== '89504e47') {
                b = Buffer.from(b.toString('utf8').replace(/^data:image\/png;base64,/, '').replace(/\s+/g, ''), 'base64');
            }
            if (b.length > 100 && b.slice(0, 4).toString('hex') === '89504e47') return b;
        } catch (e) { }
    }
    return null;
})();
console.log(SIGNATURE ? '✅ ინვოისი: ნამდვილი ხელმოწერა ჩაიტვირთა' : 'ℹ️ ინვოისი: ხელმოწერა ტექსტით (signature.png არ არის)');


const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const qtyOf = (it) => Number(it.quantity || it.qty || 1);

// ---------------- თანხა სიტყვიერად ----------------
const ONES = ['', 'ერთი', 'ორი', 'სამი', 'ოთხი', 'ხუთი', 'ექვსი', 'შვიდი', 'რვა', 'ცხრა', 'ათი',
    'თერთმეტი', 'თორმეტი', 'ცამეტი', 'თოთხმეტი', 'თხუთმეტი', 'თექვსმეტი', 'ჩვიდმეტი', 'თვრამეტი', 'ცხრამეტი'];
const TWENTIES = ['', 'ოც', 'ორმოც', 'სამოც', 'ოთხმოც'];
const HUNDREDS = ['', 'ას', 'ორას', 'სამას', 'ოთხას', 'ხუთას', 'ექვსას', 'შვიდას', 'რვაას', 'ცხრაას'];

function below100(n) {
    if (n < 20) return ONES[n];
    const q = Math.floor(n / 20), r = n % 20;
    return r ? `${TWENTIES[q]}და${ONES[r]}` : `${TWENTIES[q]}ი`;
}
function below1000(n) {
    const h = Math.floor(n / 100), r = n % 100;
    if (!h) return below100(r);
    return r ? `${HUNDREDS[h]} ${below100(r)}` : `${HUNDREDS[h]}ი`;
}
function numberWords(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    if (n === 0) return 'ნული';
    const parts = [];
    const groups = [[1e9, 'მილიარდ'], [1e6, 'მილიონ'], [1e3, 'ათას']];
    let rest = n;
    for (const [size, word] of groups) {
        const g = Math.floor(rest / size);
        rest %= size;
        if (!g) continue;
        const lead = (size === 1e3 && g === 1) ? '' : below1000(g) + ' ';
        parts.push(lead + word + (rest ? '' : 'ი'));
    }
    if (rest) parts.push(below1000(rest));
    return parts.join(' ');
}
function amountWords(sum) {
    const cents = Math.round(round2(sum) * 100);
    const lari = Math.floor(cents / 100), tetri = cents % 100;
    return `${numberWords(lari)} ლარი` + (tetri ? ` და ${numberWords(tetri)} თეთრი` : '');
}

// ---------------- მონაცემები ----------------
function unitOf(it) {
    if (it.unit) return String(it.unit);
    const n = String(it.name || '');
    if (/შეკვრ/.test(n)) return 'შეკვრა';
    if (/რულონ/.test(n) && !/რულონიანი|\d\s*რულონ/.test(n)) return 'რულონი';
    return 'ცალი';
}

function buyerOf(order) {
    const b = order.buyer || {};
    if (b.buyerType === 'company') return { name: b.companyName || '', idLabel: 'ს/ნ', id: b.companyId || '', phone: b.phone || '' };
    if (b.buyerType === 'person') return { name: b.name || '', idLabel: 'პ/ნ', id: b.personalId || '', phone: b.phone || '' };
    return { name: order.userInfo || '', idLabel: '', id: '', phone: '' };
}

// ფაილის სახელი: "261225-001 შპს ნატურალსი 1969"
function fileBase(num, order) {
    const name = buyerOf(order).name.replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return name ? `${num.code} ${name}` : num.code;
}

function buildInvoice(order, num) {
    const cart = Array.isArray(order.cart) ? order.cart : [];
    const items = cart.map((it, i) => {
        const qty = qtyOf(it), price = Number(it.price) || 0;
        return { n: i + 1, name: String(it.name || 'პროდუქტი'), unit: unitOf(it), qty, price, total: round2(price * qty) };
    });
    const total = round2(items.reduce((s, x) => s + x.total, 0));
    const vat = round2(total * INVOICE_SELLER.vatRate / (100 + INVOICE_SELLER.vatRate));
    const addr = String(order.address || '');
    return {
        number: `GLN-${num.yyyy}-${num.mm}${num.dd}-${String(num.n).padStart(3, '0')}`,
        date: `${num.dd}.${num.mm}.${num.yyyy}`,
        seller: INVOICE_SELLER,
        buyer: buyerOf(order),
        items, total, vat,
        words: amountWords(total),
        deliveryAddress: addr,
        deliveryTerm: /თბილის|tbilisi/i.test(addr) ? INVOICE_SELLER.deliveryTbilisi : INVOICE_SELLER.deliveryRegions
    };
}

// ---------------- PDF (HTML) ----------------
const gel = (n) => `₾ ${Number(n).toFixed(2)}`;

function invoiceHtml(inv, fontCss = '') {
    const s = inv.seller;
    const img = (buf, type) => buf ? `data:${type};base64,${buf.toString('base64')}` : '';
    const rows = inv.items.map(x => `<tr><td class="c">${x.n}</td><td class="pr">${esc(x.name)}</td><td class="c">${esc(x.unit)}</td>
      <td class="c">${x.qty}</td><td class="c">₾ ${x.price.toFixed(4)}</td><td class="c">${gel(x.total)}</td></tr>`).join('');
    return `<!doctype html><html lang="ka"><head><meta charset="utf-8"><title>ინვოისი ${esc(inv.number)}</title>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Georgian:wght@400;600;700&family=Noto+Serif+Georgian:wght@500&display=swap" rel="stylesheet">
<style>
${fontCss}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Noto Sans Georgian','GLSans',Arial,sans-serif;color:#1d2433;font-size:10.5px;line-height:1.5;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;padding:0 9mm 0 7mm}
.top{display:flex;justify-content:space-between;align-items:flex-end;padding:0 4mm 6px 20mm;border-bottom:6px solid #F2C232}
.top img{height:20mm;display:block}
.top h1{font-size:25px;font-weight:600;color:#17324d;padding-right:4mm;padding-bottom:6px}
.meta{display:grid;grid-template-columns:30mm 1fr 25mm 32mm;padding:4px 0 0 9mm;font-size:10.5px}
.meta b{font-weight:700}
.bar{background:#17324d;color:#fff;font-weight:700;padding:1px 4px;margin-top:12px}
.two{display:grid;grid-template-columns:1fr 1fr}
.two .bar{margin-top:16px}
.two p{padding:1px 0}
table{width:100%;border-collapse:collapse;margin-top:16px}
th{background:#17324d;color:#fff;font-weight:600;padding:7px 4px;text-align:center}
td{padding:5px 4px;border-bottom:1px solid #dde3ea;vertical-align:middle}
tr{break-inside:avoid}
.c{text-align:center;white-space:nowrap}
td.pr{text-align:center;width:42%}
.tot{width:107mm;margin:22px 0 0 auto;break-inside:avoid}
.tot div{display:flex;justify-content:space-between;background:#eef3f8;border-bottom:1px solid #d8e0ea;padding:1px 2px 1px 0;font-weight:700;color:#17324d}
.tot div span:first-child{flex:1;text-align:right;padding-right:22mm}
.tot .grand{background:#17324d;color:#fff;margin-top:14px;border:0}
.words{text-align:center;margin-top:3px;font-weight:600;padding-left:30mm}
.banks{display:grid;grid-template-columns:52mm 1fr;padding-top:2px}
.banks span{padding:1px 0}
.sign{display:flex;align-items:flex-end;gap:20px;padding:10px 0 0 12mm;position:relative}
.line{width:105mm;border-bottom:1px solid #222;height:26px;position:relative}
.line img{position:absolute;left:8mm;bottom:-6px;height:40px;max-width:70mm;object-fit:contain;object-position:left bottom}
.line i{position:absolute;left:10mm;bottom:1px;font-family:'Noto Serif Georgian','GLSans',serif;font-style:italic;font-weight:500;font-size:21px;color:#22408f;transform:skewX(-14deg) rotate(-3deg);transform-origin:left bottom;letter-spacing:.3px}
.thanks{text-align:right;padding-right:76mm;margin-top:10px;font-weight:700;color:#17324d}
</style></head><body><div class="page">
<div class="top">${LOGO ? `<img src="${img(LOGO, 'image/jpeg')}" alt="GLTrade">` : '<b>GLTRADE.GE</b>'}<h1>ინვოისი</h1></div>
<div class="meta"><span>ინვოისის №</span><b>${esc(inv.number)}</b><span>თარიღი</span><b>${esc(inv.date)}</b></div>
<div class="two">
 <div><div class="bar">გამყიდველი</div><p>დასახელება: ${esc(s.name)}</p><p>ს/ნ: ${esc(s.taxId)}</p><p>ტელეფონი: ${esc(s.phone)}</p></div>
 <div><div class="bar">მყიდველი</div><p>დასახელება: ${esc(inv.buyer.name || '—')}</p>${inv.buyer.id ? `<p>${esc(inv.buyer.idLabel)}: ${esc(inv.buyer.id)}</p>` : ''}${inv.buyer.phone ? `<p>ტელეფონი: ${esc(inv.buyer.phone)}</p>` : ''}</div>
</div>
<table><thead><tr><th style="width:8mm">№</th><th>პროდუქცია</th><th>ერთეული</th><th>რაოდენობა</th><th>ერთეულის ფასი</th><th>ჯამი</th></tr></thead><tbody>${rows}</tbody></table>
<div class="tot">
 <div><span>ჯამი (დღგ-ის ჩათვლით)</span><span>${gel(inv.total)}</span></div>
 <div><span>დღგ ${s.vatRate}%</span><span>${gel(inv.vat)}</span></div>
 <div class="grand"><span>სულ გადასახდელი</span><span>${gel(inv.total)}</span></div>
</div>
<p class="words">თანხა სიტყვიერად: ${esc(inv.words)}</p>
<div class="bar" style="margin-top:22px">საბანკო რეკვიზიტები</div>
<div class="banks">${s.banks.map(([b, iban]) => `<span>${esc(b)}</span><span>${esc(iban)}</span>`).join('')}</div>
<div class="bar">შენიშვნა / პირობები</div>
<p>მიწოდების პირობა: ${esc(inv.deliveryAddress || '—')}</p><p>სავარაუდო მიწოდების ვადა: ${esc(inv.deliveryTerm)}</p>
<div class="bar" style="margin-top:16px">${esc(s.director)}</div>
<div class="sign"><span>ხელმოწერა:</span><div class="line">${SIGNATURE ? `<img src="data:image/png;base64,${SIGNATURE.toString('base64')}" alt="">` : `<i>${esc(s.signature)}</i>`}</div></div>
<p class="thanks">${esc(s.thanks)}</p>
</div></body></html>`;
}

// ---------------- Excel ----------------
async function invoiceXlsx(inv) {
    const s = inv.seller;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'GLTrade';
    const ws = wb.addWorksheet('ინვოისი', {
        pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
        views: [{ showGridLines: false }]
    });
    ws.columns = [{ width: 6 }, { width: 46 }, { width: 11 }, { width: 12 }, { width: 16 }, { width: 14 }];
    const NAVY = 'FF17324D', GOLD = 'FFF2C232', LIGHT = 'FFEEF3F8';
    const font = { name: 'Sylfaen', size: 10 };
    const fill = (c) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
    const bar = (r, text, from = 1, to = 6) => {
        ws.mergeCells(r, from, r, to);
        const c = ws.getCell(r, from);
        c.value = text; c.font = { ...font, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(NAVY);
        for (let k = from; k <= to; k++) ws.getCell(r, k).fill = fill(NAVY);
    };

    // სათაური
    ws.getRow(1).height = 22; ws.getRow(2).height = 22; ws.getRow(3).height = 18;
    if (LOGO) ws.addImage(wb.addImage({ buffer: LOGO, extension: 'jpeg' }), { tl: { col: 0.3, row: 0.15 }, ext: { width: 150, height: 83 } });
    ws.mergeCells('E2:F3');
    Object.assign(ws.getCell('E2'), { value: 'ინვოისი' });
    ws.getCell('E2').font = { ...font, size: 20, bold: true, color: { argb: NAVY } };
    ws.getCell('E2').alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getRow(4).height = 5;
    for (let k = 1; k <= 6; k++) ws.getCell(4, k).fill = fill(GOLD);

    const put = (ref, v, extra = {}) => { const c = ws.getCell(ref); c.value = v; c.font = { ...font, ...(extra.font || {}) }; if (extra.alignment) c.alignment = extra.alignment; if (extra.numFmt) c.numFmt = extra.numFmt; return c; };
    ws.mergeCells('A5:B5');
    ws.getCell('A5').value = { richText: [{ text: 'ინვოისის №   ', font }, { text: inv.number, font: { ...font, bold: true } }] };
    put('D5', 'თარიღი', { alignment: { horizontal: 'right' } });
    ws.mergeCells('E5:F5'); put('E5', inv.date, { font: { bold: true } });

    bar(7, 'გამყიდველი', 1, 3); bar(7, 'მყიდველი', 4, 6);
    const left = [`დასახელება: ${s.name}`, `ს/ნ: ${s.taxId}`, `ტელეფონი: ${s.phone}`];
    const right = [`დასახელება: ${inv.buyer.name || '—'}`, inv.buyer.id ? `${inv.buyer.idLabel}: ${inv.buyer.id}` : '', inv.buyer.phone ? `ტელეფონი: ${inv.buyer.phone}` : ''].filter(Boolean);
    for (let i = 0; i < 3; i++) {
        ws.mergeCells(8 + i, 1, 8 + i, 3); ws.mergeCells(8 + i, 4, 8 + i, 6);
        put(ws.getCell(8 + i, 1).address, left[i] || '');
        put(ws.getCell(8 + i, 4).address, right[i] || '');
    }

    // ცხრილი
    const head = 12;
    ['№', 'პროდუქცია', 'ერთეული', 'რაოდენობა', 'ერთეულის ფასი', 'ჯამი'].forEach((t, i) => {
        const c = ws.getCell(head, i + 1);
        c.value = t; c.font = { ...font, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(NAVY);
        c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    ws.getRow(head).height = 22;
    const thin = { bottom: { style: 'thin', color: { argb: 'FFDDE3EA' } } };
    inv.items.forEach((x, i) => {
        const r = head + 1 + i;
        const row = ws.getRow(r);
        row.values = [x.n, x.name, x.unit, x.qty, x.price, null];
        ws.getCell(r, 6).value = { formula: `ROUND(D${r}*E${r},2)`, result: x.total };
        row.eachCell({ includeEmpty: true }, (c, col) => {
            c.font = font; c.border = thin;
            c.alignment = { horizontal: col === 2 ? 'left' : 'center', vertical: 'middle', wrapText: col === 2 };
        });
        ws.getCell(r, 5).numFmt = '"₾" #,##0.0000';
        ws.getCell(r, 6).numFmt = '"₾" #,##0.00';
        row.height = Math.max(18, Math.ceil(x.name.length / 48) * 15);
    });
    const last = head + inv.items.length;

    // ჯამები
    const t = last + 2;
    const totalRow = (r, label, formula, result, dark) => {
        ws.mergeCells(r, 3, r, 5);
        const l = ws.getCell(r, 3), v = ws.getCell(r, 6);
        l.value = label; v.value = { formula, result };
        v.numFmt = '"₾" #,##0.00';
        for (const c of [l, v]) {
            c.font = { ...font, bold: true, color: { argb: dark ? 'FFFFFFFF' : NAVY } };
            c.alignment = { horizontal: 'right', vertical: 'middle' };
        }
        for (let k = 3; k <= 6; k++) ws.getCell(r, k).fill = fill(dark ? NAVY : LIGHT);
    };
    totalRow(t, 'ჯამი (დღგ-ის ჩათვლით)', `SUM(F${head + 1}:F${last})`, inv.total);
    totalRow(t + 1, `დღგ ${s.vatRate}%`, `ROUND(F${t}*${s.vatRate}/${100 + s.vatRate},2)`, inv.vat);
    totalRow(t + 3, 'სულ გადასახდელი', `F${t}`, inv.total, true);
    ws.mergeCells(t + 4, 2, t + 4, 6);
    put(ws.getCell(t + 4, 2).address, `თანხა სიტყვიერად: ${inv.words}`, { font: { bold: true }, alignment: { horizontal: 'center' } });

    // რეკვიზიტები, პირობები, ხელმოწერა
    let r = t + 6;
    bar(r++, 'საბანკო რეკვიზიტები');
    s.banks.forEach(([b, iban]) => { put(`A${r}`, b); ws.mergeCells(r, 1, r, 2); ws.mergeCells(r, 3, r, 6); put(ws.getCell(r, 3).address, iban); r++; });
    r++;
    bar(r++, 'შენიშვნა / პირობები');
    ws.mergeCells(r, 1, r, 6); put(`A${r}`, `მიწოდების პირობა: ${inv.deliveryAddress || '—'}`, { alignment: { wrapText: true, vertical: 'top' } });
    ws.getRow(r).height = Math.max(15, Math.ceil((inv.deliveryAddress || '').length / 95) * 15); r++;
    ws.mergeCells(r, 1, r, 6); put(`A${r}`, `სავარაუდო მიწოდების ვადა: ${inv.deliveryTerm}`); r += 2;
    bar(r++, s.director);
    r++;
    put(`B${r}`, 'ხელმოწერა:', { alignment: { horizontal: 'right' } });
    ws.mergeCells(r, 3, r, 5);
    for (let k = 3; k <= 5; k++) ws.getCell(r, k).border = { bottom: { style: 'thin', color: { argb: 'FF222222' } } };
    ws.getRow(r).height = 30;
    const sig = ws.getCell(r, 3);
    if (SIGNATURE) ws.addImage(wb.addImage({ buffer: SIGNATURE, extension: 'png' }), { tl: { col: 2.2, row: r - 1 + 0.02 }, ext: { width: 130, height: 38 } });
    else sig.value = s.signature;
    sig.font = { name: 'Sylfaen', size: 16, italic: true, color: { argb: 'FF22408F' } };
    sig.alignment = { horizontal: 'left', vertical: 'bottom', indent: 2 };
    r += 2;
    ws.mergeCells(r, 2, r, 6);
    put(`B${r}`, s.thanks, { font: { bold: true, color: { argb: NAVY } }, alignment: { horizontal: 'center' } });

    ws.eachRow(row => row.eachCell(c => { if (!c.font || !c.font.name) c.font = { ...font, ...(c.font || {}) }; }));
    ws.pageSetup.printArea = `A1:F${r}`;
    return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { buildInvoice, invoiceHtml, invoiceXlsx, fileBase, amountWords, numberWords, INVOICE_SELLER };
