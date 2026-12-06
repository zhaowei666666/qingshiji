// 轻食记 — 个人饮食记录 PWA。数据全部保存在本机 localStorage。
const STORE_KEY = 'qsj-v1';
const MEALS = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };
const MEAL_SHARE = { breakfast: 450, lunch: 600, dinner: 650, snack: 250 }; // 参考分配
const $ = (id) => document.getElementById(id);
const PREVIEW = !!window.QSJ_PREVIEW; // 预览版：不连外部服务，用演示数据走流程

// ---------- 数据 ----------
const defaults = {
  settings: { kcal: 2000, p: 150, f: 60, c: 215, apiKey: '', model: 'claude-opus-5-5' },
  entries: {},   // { 'YYYY-MM-DD': [entry] }
  foods: {},     // 常用食物库 { key: food }
  barcodes: {},  // { JAN: foodKey } 自己补录过的条码
  weights: {},   // { 'YYYY-MM-DD': kg }
  plan: null,    // 当前每周训练计划（导入的）
  workouts: {},  // { 'YYYY-MM-DD': { day, ex: { id: { name, kind, sets:[{w,r,done}], min, inten } } } }
};
let db = load();
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY + (window.QSJ_PREVIEW ? '-preview' : '')));
    if (d) return { ...defaults, ...d, settings: { ...defaults.settings, ...d.settings } };
  } catch (e) { /* ignore */ }
  return structuredClone(defaults);
}
function save() { try { localStorage.setItem(STORE_KEY + (PREVIEW ? '-preview' : ''), JSON.stringify(db)); } catch (e) { /* 预览环境可能不能存 */ } }

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
let curDate = new Date();
const r0 = (x) => Math.round(x || 0);
const r1 = (x) => Math.round((x || 0) * 10) / 10;

function defaultMeal() {
  const h = new Date().getHours();
  if (h < 10) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 17) return 'snack';
  if (h < 22) return 'dinner';
  return 'snack';
}

// ---------- UI 工具 ----------
function toast(msg, ms = 2200) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function busy(on, text = '处理中…') { $('busyText').textContent = text; $('busy').classList.toggle('hidden', !on); }
function openSheet(id) { $(id).classList.remove('hidden'); }
function closeSheet(id) { $(id).classList.add('hidden'); if (id === 'sheetScan') stopScan(); }
document.querySelectorAll('.sheet').forEach((s) => {
  s.addEventListener('click', (e) => { if (e.target === s || e.target.classList.contains('close')) closeSheet(s.id); });
});
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- 今日页 ----------
function dayEntries(date = curDate) { return db.entries[ymd(date)] || []; }
function sum(list) {
  return list.reduce((a, e) => ({ kcal: a.kcal + e.kcal, p: a.p + e.p, f: a.f + e.f, c: a.c + e.c }), { kcal: 0, p: 0, f: 0, c: 0 });
}
function renderToday() {
  const today = ymd(new Date()), cur = ymd(curDate);
  const diff = Math.round((new Date(cur) - new Date(today)) / 864e5);
  $('dayLabel').textContent = diff === 0 ? '今天' : diff === -1 ? '昨天' : `${curDate.getMonth() + 1}月${curDate.getDate()}日`;
  $('nextDay').style.visibility = diff >= 0 ? 'hidden' : 'visible';

  const s = db.settings, list = dayEntries(), t = sum(list);
  const left = s.kcal - t.kcal;
  $('kcalLeft').textContent = r0(Math.abs(left));
  $('kcalLeftLabel').textContent = left >= 0 ? '还可以吃 (kcal)' : '超出 (kcal)';
  $('kcalEaten').textContent = r0(t.kcal);
  $('kcalGoal').textContent = s.kcal;
  const C = 2 * Math.PI * 52, ratio = Math.min(t.kcal / s.kcal, 1);
  const fg = $('ringFg'); fg.style.strokeDasharray = C; fg.style.strokeDashoffset = C * (1 - ratio);
  document.querySelector('.ring').classList.toggle('over', left < 0);
  for (const [k, bar, txt] of [['p', 'barP', 'txtP'], ['f', 'barF', 'txtF'], ['c', 'barC', 'txtC']]) {
    $(bar).style.width = Math.min(100, (t[k] / s[k]) * 100) + '%';
    $(txt).textContent = `${r0(t[k])} / ${s[k]} g`;
  }

  const box = $('meals'); box.innerHTML = '';
  const scale = s.kcal / 1950;
  for (const [m, label] of Object.entries(MEALS)) {
    const items = list.filter((e) => e.meal === m), ms = sum(items);
    const card = document.createElement('div'); card.className = 'card';
    card.innerHTML = `<div class="meal-head"><b>${label}</b><small>${r0(ms.kcal)} / 约${r0(MEAL_SHARE[m] * scale)} kcal</small></div>` +
      items.map((e) => `<div class="entry" data-id="${e.id}"><div class="n">${esc(e.name)}<small>${r1(e.amount)}${esc(e.unit)} · 蛋白${r0(e.p)} 脂${r0(e.f)} 碳${r0(e.c)}</small></div><div class="k">${r0(e.kcal)}</div></div>`).join('') +
      `<div class="add-line" data-meal="${m}">＋ 添加</div>`;
    box.appendChild(card);
  }
  box.querySelectorAll('.entry').forEach((el) => el.onclick = () => editEntry(el.dataset.id));
  box.querySelectorAll('.add-line').forEach((el) => el.onclick = () => openAdd(el.dataset.meal));
}
const curTab = () => document.querySelector('.tabs [data-tab].active')?.dataset.tab;
function rerender() { renderToday(); if (curTab() === 'workout') renderWorkout(); }
$('prevDay').onclick = () => { curDate.setDate(curDate.getDate() - 1); rerender(); };
$('nextDay').onclick = () => { curDate.setDate(curDate.getDate() + 1); rerender(); };

// ---------- 底部导航 ----------
document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.onclick = () => {
  document.querySelectorAll('.tabs [data-tab]').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  document.querySelector('.top').style.visibility = ['today', 'workout'].includes(b.dataset.tab) ? 'visible' : 'hidden';
  $('fab').style.visibility = b.dataset.tab === 'today' ? 'visible' : 'hidden';
  if (b.dataset.tab === 'workout') renderWorkout();
  if (b.dataset.tab === 'trend') renderTrend();
  if (b.dataset.tab === 'settings') fillSettings();
});
$('fab').onclick = () => openAdd(defaultMeal());

// ---------- 添加面板 ----------
function openAdd(meal) {
  $('mealSelect').value = meal;
  const foods = Object.values(db.foods).sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).slice(0, 20);
  $('recentList').innerHTML = foods.length ? foods.map((f) =>
    `<div class="item" data-key="${esc(f.key)}"><span>${esc(f.name)}</span><small>${r0(f.kcal)}kcal/${r1(f.basisAmt)}${esc(f.basisUnit)}</small></div>`).join('')
    : '<p class="muted">还没有记录。记过的食物会出现在这里，下次一点就能加。</p>';
  $('recentList').querySelectorAll('.item').forEach((el) => el.onclick = () => {
    const f = db.foods[el.dataset.key];
    closeSheet('sheetAdd');
    openFood({ ...f, amount: f.lastAmount ?? f.basisAmt }, { note: '' });
  });
  openSheet('sheetAdd');
}

// ---------- 食物编辑 ----------
let editing = null; // { food, entryId, barcode }
function openFood(food, { note = '', entryId = null, barcode = null, title = '确认食物' } = {}) {
  editing = { entryId, barcode, src: food.src || 'manual' };
  $('foodTitle').textContent = title;
  $('foodNote').textContent = note;
  $('fName').value = food.name || '';
  $('fBasisAmt').value = food.basisAmt ?? 100;
  $('fBasisUnit').value = food.basisUnit ?? 'g';
  $('fKcal').value = food.kcal ?? '';
  $('fP').value = food.p ?? '';
  $('fF').value = food.f ?? '';
  $('fC').value = food.c ?? '';
  $('fAmt').value = food.amount ?? food.basisAmt ?? 100;
  editing.packageAmt = food.packageAmt;
  $('fDelete').classList.toggle('hidden', !entryId);
  $('fSave').textContent = entryId ? '保存修改' : '记下来';
  calcFood();
  openSheet('sheetFood');
}
function readFood() {
  const n = (id) => parseFloat($(id).value) || 0;
  return {
    name: $('fName').value.trim() || '未命名食物',
    basisAmt: n('fBasisAmt') || 1, basisUnit: $('fBasisUnit').value.trim() || 'g',
    kcal: n('fKcal'), p: n('fP'), f: n('fF'), c: n('fC'), amount: n('fAmt'),
  };
}
function calcFood() {
  const f = readFood(), k = f.amount / f.basisAmt;
  $('fAmtUnit').textContent = f.basisUnit;
  $('fResult').innerHTML = `<b>${r0(f.kcal * k)}</b> kcal　蛋白 ${r1(f.p * k)}g　脂肪 ${r1(f.f * k)}g　碳水 ${r1(f.c * k)}g`;
  const unit = f.basisUnit;
  const q = [];
  if (editing?.packageAmt && editing.packageAmt !== f.basisAmt) q.push([editing.packageAmt, '整包']);
  q.push([f.basisAmt, '标示量']);
  if (/^g$|^ml$/i.test(unit)) q.push([50, ''], [100, ''], [150, ''], [200, '']);
  else q.push([0.5, ''], [1, ''], [2, '']);
  const seen = new Set();
  $('quickAmt').innerHTML = q.filter(([a]) => !seen.has(a) && seen.add(a))
    .map(([a, l]) => `<button data-a="${a}">${l ? l + ' ' : ''}${r1(a)}${esc(unit)}</button>`).join('');
  $('quickAmt').querySelectorAll('button').forEach((b) => b.onclick = () => { $('fAmt').value = b.dataset.a; calcFood(); });
}
['fBasisAmt', 'fBasisUnit', 'fKcal', 'fP', 'fF', 'fC', 'fAmt'].forEach((id) => $(id).addEventListener('input', calcFood));

const foodKey = (f) => f.name + '|' + f.basisAmt + f.basisUnit;
$('fSave').onclick = () => {
  const f = readFood();
  if (!f.amount) return toast('请填写吃了多少');
  const k = f.amount / f.basisAmt;
  const key = foodKey(f);
  db.foods[key] = { key, name: f.name, basisAmt: f.basisAmt, basisUnit: f.basisUnit, kcal: f.kcal, p: f.p, f: f.f, c: f.c,
    packageAmt: editing.packageAmt, lastAmount: f.amount, lastUsed: Date.now() };
  if (editing.barcode) db.barcodes[editing.barcode] = key;
  const entry = { name: f.name, amount: f.amount, unit: f.basisUnit, foodKey: key,
    kcal: f.kcal * k, p: f.p * k, f: f.f * k, c: f.c * k, src: editing.src };
  if (editing.entryId) {
    for (const list of Object.values(db.entries)) {
      const i = list.findIndex((e) => e.id === editing.entryId);
      if (i >= 0) list[i] = { ...list[i], ...entry };
    }
  } else {
    const d = ymd(curDate);
    (db.entries[d] ||= []).push({ id: crypto.randomUUID(), meal: $('mealSelect').value, time: Date.now(), ...entry });
  }
  save(); closeSheet('sheetFood'); renderToday();
  toast(`已记录 ${r0(entry.kcal)} kcal`);
};
function editEntry(id) {
  const e = dayEntries().find((x) => x.id === id); if (!e) return;
  const base = db.foods[e.foodKey];
  const k = base ? e.amount / base.basisAmt : 1;
  const food = base ? { ...base, amount: e.amount }
    : { name: e.name, basisAmt: e.amount, basisUnit: e.unit, kcal: e.kcal / k, p: e.p / k, f: e.f / k, c: e.c / k, amount: e.amount };
  openFood(food, { entryId: id, title: '修改记录' });
}
$('fDelete').onclick = () => {
  const d = ymd(curDate);
  db.entries[d] = (db.entries[d] || []).filter((e) => e.id !== editing.entryId);
  save(); closeSheet('sheetFood'); renderToday(); toast('已删除');
};
$('btnManual').onclick = () => {
  closeSheet('sheetAdd');
  const code = pendingBarcode; pendingBarcode = null;
  openFood({ basisAmt: 100, basisUnit: 'g' }, { barcode: code, note: '按包装上的数字填写即可。' });
};

// ---------- 扫条形码 ----------
let scanControls = null;
let pendingBarcode = null;
$('btnScan').onclick = async () => {
  closeSheet('sheetAdd'); openSheet('sheetScan');
  $('janInput').value = ''; $('scanMsg').textContent = '正在打开摄像头…';
  try {
    if (PREVIEW) throw new Error('preview');
    const { BrowserMultiFormatReader } = await import('https://esm.sh/@zxing/browser@0.1.5');
    const reader = new BrowserMultiFormatReader();
    scanControls = await reader.decodeFromConstraints(
      { video: { facingMode: 'environment' } }, $('scanVideo'),
      (result) => { if (result) { const code = result.getText(); stopScan(); lookupBarcode(code); } });
    $('scanMsg').textContent = '把条形码放进画面中间，横着拍更容易识别。';
  } catch (e) {
    console.error(e);
    $('scanMsg').textContent = PREVIEW ? '预览里不能开摄像头。输入以1结尾的数字（如 4901）演示「查到」，以其他数字结尾演示「查不到→拍照」。'
      : '打不开摄像头（需要https网址并允许相机权限）。可以直接输入条码下面的数字。';
  }
};
function stopScan() { try { scanControls?.stop(); } catch (e) { /* ignore */ } scanControls = null; }
$('janGo').onclick = () => { const c = $('janInput').value.replace(/\D/g, ''); if (c.length >= (PREVIEW ? 1 : 8)) { stopScan(); lookupBarcode(c); } else toast('条码一般是8或13位数字'); };

async function lookupBarcode(code) {
  closeSheet('sheetScan');
  // 1) 先查自己补录过的
  const mine = db.barcodes[code] && db.foods[db.barcodes[code]];
  if (mine) return openFood({ ...mine, amount: mine.lastAmount ?? mine.basisAmt, src: 'barcode' }, { barcode: code, note: `条码 ${code}（我的食物库）` });
  // 2) 查 Open Food Facts 公开数据库
  busy(true, '查询商品数据库…');
  let food = null;
  if (PREVIEW) {
    await demo();
    if (code.endsWith('1')) food = { name: 'ブルガリアヨーグルト 脂肪0（演示）', basisAmt: 100, basisUnit: 'g', kcal: 54, p: 4, f: 0, c: 9.5, packageAmt: 400, amount: 400, src: 'barcode' };
  } else try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_ja,brands,nutriments,serving_size,serving_quantity,product_quantity,quantity`;
    const res = await fetch(url);
    const j = await res.json();
    const p = j.product;
    if (j.status === 1 && p && p.nutriments) {
      const n = p.nutriments;
      let kcal = n['energy-kcal_100g'];
      if (kcal == null && n.energy_100g != null) kcal = n.energy_100g / 4.184;
      if (kcal != null) {
        food = { name: [p.product_name_ja || p.product_name, p.brands].filter(Boolean).join(' / ') || `商品 ${code}`,
          basisAmt: 100, basisUnit: 'g', kcal: +kcal, p: +(n.proteins_100g || 0), f: +(n.fat_100g || 0), c: +(n.carbohydrates_100g || 0),
          packageAmt: parseFloat(p.product_quantity) || undefined, src: 'barcode' };
        food.amount = food.packageAmt || parseFloat(p.serving_quantity) || 100;
      }
    }
  } catch (e) { console.error(e); }
  busy(false);
  if (food) return openFood(food, { barcode: code, note: `条码 ${code}，数据来自 Open Food Facts（志愿者录入，请对照包装核对）。` });
  // 3) 查不到 → 拍营养成分表
  // （iOS不允许程序自动打开相机，所以回到添加面板让用户点「拍营养成分表」）
  pendingBarcode = code;
  openAdd($('mealSelect').value);
  toast('数据库里没有这个商品。点「拍营养成分表」拍包装背面，下次扫这个码就能直接出来', 5000);
}

// ---------- 拍营养成分表（AI识别） ----------
$('photoInput').addEventListener('change', async (ev) => {
  const file = ev.target.files[0]; ev.target.value = '';
  if (!file) { pendingBarcode = null; return; }
  closeSheet('sheetAdd');
  const code = pendingBarcode; pendingBarcode = null;
  if (!PREVIEW && !db.settings.apiKey) { toast('请先在「设置」里填 Claude API 密钥'); return; }
  busy(true, 'AI正在读营养成分表…');
  try {
    const img = await shrinkImage(file);
    const r = PREVIEW ? await demo({ found: true, name: 'サラダチキン スモーク（演示）', basis_amount: 1, basis_unit: '袋', kcal: 121, protein: 25.3, fat: 1.9, carbs: 0.6, package_amount: 0 })
      : await askClaude([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } },
      { type: 'text', text: LABEL_PROMPT },
    ]);
    busy(false);
    if (!r.found) return toast('没认出营养成分表，请靠近一点、拍清楚再试', 3500);
    openFood(fromAi(r, 'photo'), { barcode: code, note: (code ? `条码 ${code}，` : '') + 'AI读取结果，请对照包装核对数字。' });
  } catch (e) { busy(false); aiError(e); }
});

$('btnAiText').onclick = () => { closeSheet('sheetAdd'); $('aiTextInput').value = ''; openSheet('sheetText'); setTimeout(() => $('aiTextInput').focus(), 100); };
$('aiTextGo').onclick = async () => {
  const q = $('aiTextInput').value.trim();
  if (!q) return toast('先输入食物名称');
  if (!PREVIEW && !db.settings.apiKey) { toast('请先在「设置」里填 Claude API 密钥'); return; }
  closeSheet('sheetText'); busy(true, 'AI估算中…');
  try {
    const r = PREVIEW ? await demo({ found: true, name: q, basis_amount: 1, basis_unit: '份', kcal: 650, protein: 22, fat: 20, carbs: 90, package_amount: 0 })
      : await askClaude([{ type: 'text', text: TEXT_PROMPT + q }]);
    busy(false);
    openFood(fromAi(r, 'ai-text'), { note: 'AI估算值，误差可能有10–30%。有包装的东西尽量拍营养表。' });
  } catch (e) { busy(false); aiError(e); }
};

const demo = (r) => new Promise((ok) => setTimeout(() => ok(r), 1200));
function fromAi(r, src) {
  const food = { name: r.name, basisAmt: r.basis_amount || 1, basisUnit: r.basis_unit || '份',
    kcal: r.kcal, p: r.protein, f: r.fat, c: r.carbs, src };
  if (r.package_amount > 0 && r.package_amount !== food.basisAmt) food.packageAmt = r.package_amount;
  food.amount = food.packageAmt || food.basisAmt;
  return food;
}
function aiError(e) {
  console.error(e);
  const s = e?.status;
  toast(s === 401 ? 'API密钥不对，请到设置里检查' : s === 429 ? '请求太频繁，稍等再试' : 'AI识别失败：' + (e?.message || e), 4000);
}

const LABEL_PROMPT = `这是日本食品包装上的「栄養成分表示」照片。请读出数值：
- name: 商品名（看得到就写，日文原文即可；看不到写「拍照食品」）
- basis_amount / basis_unit: 营养标示的基准，例如「1個(120g)当たり」→ 1 和 "個"；「100gあたり」→ 100 和 "g"；「1食分」→ 1 和 "食"。
- kcal（エネルギー）、protein（たんぱく質）、fat（脂質）、carbs（炭水化物。若只写糖質和食物繊維，则相加）
- package_amount: 如果标签写了内容量且单位与基准相同（如 内容量 200g，基准是 g），填它；否则填 0。
- found: 照片里确实有营养成分表就 true，否则 false 且数值填 0。
只用照片上印的数字，不要猜。`;
const TEXT_PROMPT = `请估算下面这份食物的营养（按日本常见份量和日本便利店/连锁店的实际产品）。basis_amount/basis_unit 用用户描述的份量单位（如 1 和 "個"、1 和 "杯"），数值是这一份的值。found 填 true，package_amount 填 0，name 写简短的食物名。食物：`;
const AI_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['found', 'name', 'basis_amount', 'basis_unit', 'kcal', 'protein', 'fat', 'carbs', 'package_amount'],
  properties: {
    found: { type: 'boolean' }, name: { type: 'string' },
    basis_amount: { type: 'number' }, basis_unit: { type: 'string' },
    kcal: { type: 'number' }, protein: { type: 'number' }, fat: { type: 'number' }, carbs: { type: 'number' },
    package_amount: { type: 'number' },
  },
};

let anthropicClient = null, clientKey = null;
async function askClaude(content) {
  if (!anthropicClient || clientKey !== db.settings.apiKey) {
    const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk');
    // 自用：密钥只存在本机浏览器，直接从浏览器调用
    anthropicClient = new Anthropic({ apiKey: db.settings.apiKey, dangerouslyAllowBrowser: true });
    clientKey = db.settings.apiKey;
  }
  const resp = await anthropicClient.beta.messages.create({
    model: db.settings.model || 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_SCHEMA } },
    messages: [{ role: 'user', content }],
  });
  if (resp.stop_reason === 'refusal') throw new Error('AI拒绝了这次请求');
  const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

function shrinkImage(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.85).split(',')[1]);
    };
    img.onerror = reject; img.src = url;
  });
}

// ---------- 趋势 ----------
function bars(el, values, labels, goal, fmt) {
  const max = Math.max(goal || 0, ...values.filter((v) => v != null)) * 1.1 || 1;
  el.innerHTML = values.map((v, i) => `<div class="col">${v != null ? `<small>${fmt(v)}</small><i class="${goal && v > goal ? 'over' : ''}" style="height:${(v / max) * 80}%"></i>` : ''}<small>${labels[i]}</small></div>`).join('') +
    (goal ? `<div class="goal" style="bottom:${(goal / max) * 80 + 14}%"></div>` : '');
}
function renderTrend() {
  const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 13 + i); return d; });
  const kc = days.map((d) => { const l = db.entries[ymd(d)]; return l?.length ? sum(l).kcal : null; });
  bars($('kcalChart'), kc, days.map((d) => d.getDate()), db.settings.kcal, (v) => r0(v));
  const logged = kc.filter((v) => v != null);
  $('avgLine').textContent = logged.length ? `记录了 ${logged.length} 天，平均 ${r0(logged.reduce((a, b) => a + b, 0) / logged.length)} kcal/天（虚线是目标）` : '还没有记录';

  const ws = Object.entries(db.weights).sort().slice(-14);
  bars($('weightChart'), ws.map((w) => w[1]), ws.map((w) => +w[0].slice(8)), 0, (v) => r1(v));
  $('weightLine').textContent = ws.length >= 2 ? `从 ${ws[0][1]}kg 到 ${ws.at(-1)[1]}kg，变化 ${r1(ws.at(-1)[1] - ws[0][1])}kg` : ws.length ? `最近 ${ws[0][1]}kg` : '每周同一时间（早上起床后）称一次就够了';
  $('weightInput').value = db.weights[ymd(new Date())] || '';
  renderProgress();
}
$('saveWeight').onclick = () => {
  const w = parseFloat($('weightInput').value);
  if (!(w > 20 && w < 300)) return toast('请输入体重 kg');
  db.weights[ymd(new Date())] = w; save(); renderTrend(); toast('已记录体重');
};

// ---------- 设置 ----------
function fillSettings() {
  const s = db.settings;
  $('setKcal').value = s.kcal; $('setP').value = s.p; $('setF').value = s.f; $('setC').value = s.c;
  $('setKey').value = s.apiKey; $('setModel').value = s.model;
}
$('saveSettings').onclick = () => {
  const n = (id, d) => parseFloat($(id).value) || d;
  Object.assign(db.settings, { kcal: n('setKcal', 2000), p: n('setP', 150), f: n('setF', 60), c: n('setC', 215),
    apiKey: $('setKey').value.trim(), model: $('setModel').value.trim() || 'claude-opus-5-5' });
  save(); renderToday(); toast('设置已保存');
};
$('exportData').onclick = () => {
  const backup = { ...db, settings: { ...db.settings, apiKey: '' } }; // 备份里不含密钥
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
  a.download = `轻食记备份-${ymd(new Date())}.json`; a.click();
};
$('importData').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d.entries) throw new Error();
    const key = db.settings.apiKey;
    db = { ...defaults, ...d, settings: { ...defaults.settings, ...d.settings, apiKey: key } };
    save(); renderToday(); fillSettings(); toast('导入成功');
  } catch { toast('文件格式不对'); }
};

// ---------- 训练 ----------
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const weekdayKey = (d) => String(d.getDay() || 7); // 周一=1 … 周日=7
const num = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
const repRange = (it) => { const [a, b] = String(it.reps || '12-15').split('-').map(Number); return [a || 12, b || a || 15]; };

// 某动作在某日期之前的全部记录（旧→新）
function history(id, before) {
  return Object.keys(db.workouts).filter((d) => d < before).sort()
    .map((d) => ({ date: d, rec: db.workouts[d].ex?.[id] }))
    .filter((h) => h.rec && (h.rec.sets?.some((x) => x.done) || h.rec.min));
}
const doneSets = (rec) => (rec?.sets || []).filter((x) => x.done && num(x.w) != null);
const topW = (rec) => Math.max(...doneSets(rec).map((x) => +x.w), 0);
const volume = (rec) => doneSets(rec).reduce((a, x) => a + (+x.w) * (+x.r || 0), 0);
const fmtSets = (rec, kind) => doneSets(rec).map((x) => kind === 'time' ? `${x.w}秒` : `${x.w}×${x.r}`).join('，');
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;

function suggest(it, last) {
  if (it.kind === 'time') {
    if (!last) return { w: it.start };
    const t = topW(last);
    return { w: doneSets(last).length >= (it.sets || 3) ? t + (it.step || 10) : t, up: doneSets(last).length >= (it.sets || 3) };
  }
  const [, hi] = repRange(it);
  if (!last || !doneSets(last).length) return { w: it.start, r: hi };
  const t = topW(last), sets = doneSets(last).filter((x) => +x.w === t);
  const allMax = sets.length >= (it.sets || 3) && sets.every((x) => +x.r >= hi);
  return allMax ? { w: t + (it.step || 2.5), r: repRange(it)[0], up: true } : { w: t, r: hi };
}

function woRecord(create) {
  const d = ymd(curDate);
  if (!db.workouts[d] && create) db.workouts[d] = { day: woDay, ex: {} };
  return db.workouts[d];
}
let woDay = null;
function renderWorkout() {
  const plan = db.plan;
  if (!plan) { $('woTitle').textContent = '还没有训练计划'; $('woSub').textContent = ''; $('woList').innerHTML = ''; $('woNote').textContent = '点下面「导入新一周计划」。'; $('woDaySel').innerHTML = ''; return; }
  const rec = db.workouts[ymd(curDate)];
  const wk = weekdayKey(curDate);
  woDay = rec?.day || (plan.days[wk] ? wk : 'rest');
  const opts = Object.keys(plan.days).sort().map((k) => `<option value="${k}">周${WEEK[k % 7]}：${esc(plan.days[k].title)}</option>`).join('');
  $('woDaySel').innerHTML = `<option value="rest">休息日</option>` + opts;
  $('woDaySel').value = woDay;
  $('woSub').textContent = plan.title || '';
  $('woNote').textContent = plan.note || '';
  const day = plan.days[woDay];
  if (!day) {
    $('woTitle').textContent = `周${WEEK[curDate.getDay()]} · 休息日`;
    $('woList').innerHTML = '<div class="card muted">今天没有安排。想练的话，右上角选一天的计划。散步30分钟也很好。</div>';
    return;
  }
  $('woTitle').textContent = `周${WEEK[woDay % 7]} · ${day.title}`;
  const before = ymd(curDate);
  $('woList').innerHTML = day.items.map((it) => {
    const r = rec?.ex?.[it.id];
    const hist = history(it.id, before), last = hist.at(-1)?.rec, first = hist[0]?.rec;
    let lastLine = '第一次做这个动作，从起始重量开始，宁轻勿重。';
    if (it.kind === 'cardio') {
      lastLine = last ? `上次 ${md(hist.at(-1).date)}：${last.min || '?'}分钟 ${esc(last.inten || '')}` : '第一次做，按起始强度来。';
      return `<div class="card ex" data-id="${it.id}">
        <div class="ex-name">${esc(it.name)}</div><div class="ex-cn">${esc(it.cn || '')}</div>
        <div class="ex-meta">目标 <b>${esc(it.target || '')}</b> · 起始 ${esc(it.start || '')}</div>
        <div class="ex-last">${lastLine}</div>
        <div class="cardio"><input data-f="min" type="number" inputmode="decimal" placeholder="分钟" value="${esc(r?.min ?? '')}">
          <input data-f="inten" type="text" placeholder="${esc(last?.inten || '坡度/档位/速度')}" value="${esc(r?.inten ?? '')}">
          <button class="ok ${r?.min ? 'on' : ''}" data-f="cardiook">✓</button></div>
        ${it.tip ? `<div class="tip">${esc(it.tip)}</div>` : ''}</div>`;
    }
    const sg = suggest(it, last);
    const unit = it.kind === 'time' ? '秒' : 'kg';
    if (last) {
      const gain = topW(last) - topW(first);
      lastLine = `上次 ${md(hist.at(-1).date)}：${fmtSets(last, it.kind)}` +
        (sg.up ? `<br><span class="up">上次全部做满 → 今天试 ${r1(sg.w)}${unit}</span>` : '') +
        (hist.length > 1 && gain ? `<br>比第一次（${md(hist[0].date)}）<span class="up">${gain > 0 ? '+' : ''}${r1(gain)}${unit}</span>` : '');
    }
    const n = Math.max(it.sets || 3, r?.sets?.length || 0);
    const rows = [...Array(n)].map((_, i) => {
      const s = r?.sets?.[i] || {};
      return it.kind === 'time'
        ? `<div class="set ${s.done ? 'done' : ''}" data-i="${i}"><span>第${i + 1}组</span><input data-f="w" type="number" inputmode="decimal" placeholder="${r1(sg.w)}" value="${esc(s.w ?? '')}"><span>秒</span><span></span><span></span><button class="ok">✓</button></div>`
        : `<div class="set ${s.done ? 'done' : ''}" data-i="${i}"><span>第${i + 1}组</span><input data-f="w" type="number" inputmode="decimal" placeholder="${r1(sg.w)}" value="${esc(s.w ?? '')}"><span>kg ×</span><input data-f="r" type="number" inputmode="numeric" placeholder="${sg.r}" value="${esc(s.r ?? '')}"><span>次</span><button class="ok">✓</button></div>`;
    }).join('');
    const target = it.kind === 'time' ? `${it.sets || 3}组 × ${esc(it.target || '')}` : `${it.sets || 3}组 × ${esc(it.reps || '12-15')}次`;
    return `<div class="card ex" data-id="${it.id}">
      <div class="ex-name">${esc(it.name)}</div><div class="ex-cn">${esc(it.cn || '')}</div>
      <div class="ex-meta">目标 <b>${target}</b> · 起始 ${esc(it.start)}${unit}</div>
      <div class="ex-last">${lastLine}</div>${rows}
      <span class="addset">＋ 加一组</span>${it.tip ? `<div class="tip">${esc(it.tip)}</div>` : ''}</div>`;
  }).join('');

  $('woList').querySelectorAll('.ex').forEach((card) => {
    const it = day.items.find((x) => x.id === card.dataset.id);
    const getEx = () => { const R = woRecord(true); R.day = woDay; return (R.ex[it.id] ||= { name: it.name, kind: it.kind, sets: [] }); };
    card.querySelectorAll('.set').forEach((row) => {
      const i = +row.dataset.i;
      const write = (done) => {
        const ex = getEx(), w = row.querySelector('[data-f=w]'), rr = row.querySelector('[data-f=r]');
        if (done && !w.value) w.value = w.placeholder;
        if (done && rr && !rr.value) rr.value = rr.placeholder;
        ex.sets[i] = { w: w.value, r: rr ? rr.value : '', done: done ?? ex.sets[i]?.done ?? false };
        for (let k = 0; k < ex.sets.length; k++) ex.sets[k] ||= { w: '', r: '', done: false };
        row.classList.toggle('done', ex.sets[i].done);
        save();
      };
      row.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => write()));
      row.querySelector('.ok').onclick = () => {
        const done = !row.classList.contains('done'); write(done);
        if (done) {
          // 下一组默认沿用这一组的重量
          const next = row.nextElementSibling;
          if (next?.classList.contains('set')) { const nw = next.querySelector('[data-f=w]'); if (!nw.value) nw.placeholder = row.querySelector('[data-f=w]').value; }
          toast(`第${i + 1}组完成，休息60–90秒`);
        }
      };
    });
    card.querySelector('.addset')?.addEventListener('click', () => { const ex = getEx(); ex.sets.push({ w: '', r: '', done: false }); save(); renderWorkout(); });
    const ok = card.querySelector('[data-f=cardiook]');
    if (ok) {
      const write = () => { const ex = getEx(); ex.min = card.querySelector('[data-f=min]').value; ex.inten = card.querySelector('[data-f=inten]').value; save(); };
      card.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', write));
      ok.onclick = () => { const m = card.querySelector('[data-f=min]'); if (!m.value) m.value = parseFloat(it.target) || 25; write(); ok.classList.add('on'); toast('有氧已记录'); };
    }
  });
}
$('woDaySel').onchange = () => {
  woDay = $('woDaySel').value;
  const R = db.workouts[ymd(curDate)];
  if (R) { R.day = woDay; save(); } else { /* 没记录时只是临时切换 */ }
  const keep = woDay; renderWorkoutWith(keep);
};
function renderWorkoutWith(day) {
  const d = ymd(curDate);
  if (!db.workouts[d]) { db.workouts[d] = { day, ex: {} }; renderWorkout(); if (!Object.keys(db.workouts[d].ex).length) delete db.workouts[d]; return; }
  renderWorkout();
}

// 进步汇总（趋势页）
function renderProgress() {
  const ids = {};
  for (const d of Object.keys(db.workouts).sort()) {
    for (const [id, rec] of Object.entries(db.workouts[d].ex || {})) {
      if (!(doneSets(rec).length || rec.min)) continue;
      (ids[id] ||= { name: rec.name, kind: rec.kind, list: [] }).list.push({ d, rec });
    }
  }
  const rows = Object.values(ids).map((x) => {
    const f = x.list[0], l = x.list.at(-1), n = x.list.length;
    if (x.kind === 'cardio') {
      const a = +f.rec.min || 0, b = +l.rec.min || 0;
      return `<div class="prog"><div>${esc(x.name)}<small>${n}次 · 最近 ${md(l.d)} ${b}分钟 ${esc(l.rec.inten || '')}</small></div><div class="d ${b > a ? 'up' : ''}">${n < 2 ? '首次' : (b - a > 0 ? '+' : '') + (b - a) + '分钟'}</div></div>`;
    }
    const unit = x.kind === 'time' ? '秒' : 'kg';
    const a = topW(f.rec), b = topW(l.rec);
    const va = volume(f.rec), vb = volume(l.rec);
    const vol = x.kind === 'strength' && va ? ` · 训练量 ${r0(va)}→${r0(vb)}kg` : '';
    return `<div class="prog"><div>${esc(x.name)}<small>${n}次 · 首次 ${r1(a)}${unit} → 最近 ${r1(b)}${unit}${vol}</small></div><div class="d ${b > a ? 'up' : ''}">${n < 2 ? '首次' : (b - a > 0 ? '+' : '') + r1(b - a) + unit}</div></div>`;
  });
  const days = Object.values(db.workouts).filter((w) => Object.values(w.ex || {}).some((r) => doneSets(r).length || r.min)).length;
  $('woProgress').innerHTML = rows.length ? `<p class="muted">一共练了 ${days} 天。训练量 = 每组重量×次数之和。</p>` + rows.join('')
    : '<p class="muted">练完在「训练」页点 ✓ 记录，这里会显示每个动作比第一次进步了多少。</p>';
}

// 导入计划
function importPlan(text) {
  try {
    const p = JSON.parse(text);
    if (p.type !== 'qsj-plan' || !p.days) throw new Error();
    db.plan = p; save(); closeSheet('sheetImport'); renderWorkout();
    toast(`已导入：${p.title || '训练计划'}`);
  } catch { toast('内容格式不对，请把计划整段复制进来'); }
}
$('woImportBtn').onclick = () => { $('importText').value = ''; openSheet('sheetImport'); };
$('importGo').onclick = () => importPlan($('importText').value.trim());
$('importFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importPlan(await f.text()); };
async function ensurePlan() {
  if (db.plan) return;
  try { const r = await fetch('plans/week01.json'); if (r.ok) { db.plan = await r.json(); save(); } } catch (e) { /* ignore */ }
}

// ---------- 启动 ----------
renderToday();
ensurePlan();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
