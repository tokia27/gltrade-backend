// =====================================================================
// შეკვეთების დღიური რიგითობა: 261225-001, 261225-002 ...
//   Render-ის უფასო სერვერი იძინებს და მეხსიერება იშლება, ამიტომ
//   მრიცხველი ინახება GitHub-ზე — საიტის repository-ს ცალკე ბრენჩში
//   (order-counter), რომელიც საიტს არ ეხება. საჭიროა იგივე GITHUB_TOKEN.
//   GitHub თუ მიუწვდომელია — მრიცხველი დროებით მეხსიერებაში ითვლის.
// =====================================================================

const REPO = process.env.GITHUB_REPO || 'tokia27/gltrade';
const GH_API = process.env.GITHUB_API || 'https://api.github.com';
const BRANCH = process.env.COUNTER_BRANCH || 'order-counter';
const FILE = 'counter.json';

// თბილისის დღე: { yymmdd: '261225', yyyy: '2026', mm: '12', dd: '25' }
function tbilisiDay(d = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Tbilisi', day: '2-digit', month: '2-digit', year: 'numeric'
    }).formatToParts(d).map(x => [x.type, x.value]));
    return { yymmdd: p.year.slice(2) + p.month + p.day, yyyy: p.year, mm: p.month, dd: p.day };
}

async function gh(method, path, body) {
    const res = await fetch(`${GH_API}/repos/${REPO}${path}`, {
        method,
        headers: {
            'Authorization': `Bearer ${process.env.GITHUB_TOKEN}`,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'gltrade-orders',
            ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(6000)
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

// ბრენჩი თუ არ არსებობს — იქმნება ცარიელი (საიტის ფაილების გარეშე)
async function ensureBranch(content) {
    const ref = await gh('GET', `/git/ref/heads/${BRANCH}`);
    if (ref.ok) return false;
    if (ref.status !== 404) throw new Error(`GitHub ref ${ref.status}`);
    const tree = await gh('POST', '/git/trees', { tree: [{ path: FILE, mode: '100644', type: 'blob', content }] });
    if (!tree.ok) throw new Error(`GitHub tree ${tree.status} ${tree.data.message || ''}`);
    const commit = await gh('POST', '/git/commits', { message: 'შეკვეთების მრიცხველი', tree: tree.data.sha, parents: [] });
    if (!commit.ok) throw new Error(`GitHub commit ${commit.status} ${commit.data.message || ''}`);
    const made = await gh('POST', '/git/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.data.sha });
    if (!made.ok && made.status !== 422) throw new Error(`GitHub branch ${made.status} ${made.data.message || ''}`);
    return made.ok; // true — ბრენჩი ახლა შეიქმნა ამ მნიშვნელობით
}

const memory = { day: '', n: 0 };
let queue = Promise.resolve();

async function nextFromGitHub(day) {
    for (let attempt = 0; attempt < 5; attempt++) {
        const cur = await gh('GET', `/contents/${FILE}?ref=${BRANCH}`);
        if (cur.status === 404) {
            const content = JSON.stringify({ day, n: 1 }) + '\n';
            if (await ensureBranch(content)) return 1;
            continue; // ბრენჩი უკვე იყო — თავიდან ვკითხულობთ
        }
        if (!cur.ok) throw new Error(`GitHub read ${cur.status} ${cur.data.message || ''}`);
        let state = {};
        try { state = JSON.parse(Buffer.from(cur.data.content || '', 'base64').toString('utf8')); } catch (e) { }
        const n = state.day === day ? (Number(state.n) || 0) + 1 : 1;
        const put = await gh('PUT', `/contents/${FILE}`, {
            message: `შეკვეთა ${day}-${String(n).padStart(3, '0')}`,
            content: b64(JSON.stringify({ day, n }) + '\n'),
            sha: cur.data.sha, branch: BRANCH
        });
        if (put.ok) return n;
        if (put.status !== 409 && put.status !== 422) throw new Error(`GitHub write ${put.status} ${put.data.message || ''}`);
        await new Promise(r => setTimeout(r, 300 + Math.random() * 700)); // ერთდროული შეკვეთა — ვიმეორებთ
    }
    throw new Error('GitHub: მრიცხველი ვერ განახლდა');
}

// აბრუნებს { day, n, code: '261225-001', yyyy, mm, dd }
function nextOrderNumber(date = new Date()) {
    const run = async () => {
        const d = tbilisiDay(date);
        let n;
        try {
            if (!process.env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN არ არის');
            n = await nextFromGitHub(d.yymmdd);
        } catch (e) {
            console.error('⚠️ მრიცხველი GitHub-ზე ვერ განახლდა, ვითვლი მეხსიერებაში:', e.message);
            n = (memory.day === d.yymmdd ? memory.n : 0) + 1;
        }
        if (memory.day !== d.yymmdd || n > memory.n) Object.assign(memory, { day: d.yymmdd, n });
        return { ...d, day: d.yymmdd, n, code: `${d.yymmdd}-${String(n).padStart(3, '0')}` };
    };
    const p = queue.then(run, run);
    queue = p.catch(() => { });
    return p;
}

module.exports = { nextOrderNumber, tbilisiDay };
