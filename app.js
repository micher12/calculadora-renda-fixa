/* ===== Aporte · comparador de renda fixa =====
   Dados: Banco Central (SGS + Focus/Olinda). Cálculo 100% no navegador.
   Cada produto tem taxa e vencimento próprios; o ranking usa o retorno real líquido ao ano. */
'use strict';

/* ---------- snapshot local (fallback offline) ---------- */
// Valores reais consultados no BCB em 30/12/2026. Usados só se a API falhar.
const FALLBACK = {
  surveyDate: '2026-12-24',
  selicMeta: 13.75, selicMetaDate: '30/12/2026',
  cdi: 13.65, cdiDate: '29/12/2026',
  ipca12m: 4.82, ipca12mDate: '11/2026',
  focus: {
    selic: { 2027: 12.75, 2028: 11.0, 2029: 10.5, 2030: 10.0, 2031: 10.0 },
    ipca: { 2026: 5.2133, 2027: 5.3818, 2028: 4.0952, 2029: 4.0, 2030: 3.95 }
  }
};
const MAX_YEARS = 40;
const MIN_YEARS = 1;

const state = {
  macro: structuredClone(FALLBACK),
  meta: { status: 'loading', fetchedAt: null, liveParts: [], fallbackParts: [] },
  // inputs (números já parseados)
  amount: 10000,
  irEnabled: true,
  cdbPct: 103, cdbYears: 7, cdbExempt: false,
  preRate: 14.97, preYears: 7, preExempt: false,
  ipcaRate: 7.25, ipcaYears: 7, ipcaExempt: false,
  cdiMode: 'focus', cdiManual: 11,
  ipcaMode: 'focus', ipcaManual: 4.5
};

/* ---------- utilidades ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function parseNum(str) {
  if (typeof str === 'number') return str;
  let s = String(str ?? '').trim().replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  const neg = s.startsWith('-');
  s = s.replace(/-/g, '');
  const hasComma = s.includes(','), hasDot = s.includes('.');
  if (hasComma && hasDot) {
    // "1.234,56" → ponto é milhar
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    s = s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    // "10.000" ou "1.234.567" → pontos são milhares
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1 && parts[0].length <= 3)) {
      s = parts.join('');
    }
  }
  const n = parseFloat(s);
  return neg ? -n : n;
}

function parseAmount(str) {
  let s = String(str ?? '').trim().replace(/[^\d.,]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.join('');
    else if (parts.length === 2 && parts[1].length === 3) s = parts.join('');
  }
  return parseFloat(s);
}

const nf = (min, max) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max });
function fmtNum(v, min = 0, max = 2) { return isFinite(v) ? nf(min, max).format(v) : '—'; }
function fmtPct(v, d = 2, sign = false) {
  if (!isFinite(v)) return '—';
  const s = nf(d, d).format(v) + '%';
  return (sign && v > 0 ? '+' : '') + s;
}
function fmtPP(v, d = 2) {
  if (!isFinite(v)) return '—';
  return nf(d, d).format(Math.abs(v)) + ' p.p.';
}
function moneyParts(v) {
  if (!isFinite(v)) return { int: '—', cents: '' };
  const [int, cents] = v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split(',');
  return { int, cents };
}
function fmtMoney(v) { return 'R$ ' + fmtNum(v, 2, 2); }
function fmtDateBR(d) { // 'YYYY-MM-DD' → 'DD/MM/YYYY'
  const [y, m, dd] = String(d).split('-');
  return dd ? `${dd}/${m}/${y}` : d;
}
function parseBRDate(s) { // 'DD/MM/YYYY' → Date
  const [d, m, y] = String(s).split('/').map(Number);
  return new Date(y, m - 1, d);
}

/* ---------- dados do BCB ---------- */
const SGS = (code, tail = '') => `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${code}/dados${tail ? '/' + tail : ''}`;

async function fetchJSON(url, timeout = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function fetchSGSLast(code) {
  const data = await fetchJSON(`${SGS(code, 'ultimos/1')}?formato=json`);
  if (!Array.isArray(data) || !data.length) throw new Error('vazio');
  const last = data[data.length - 1];
  return { value: parseFloat(last.valor), date: last.data };
}

async function fetchSelicMeta() {
  // busca os últimos 20 dias até hoje; se a série tiver datas futuras, ignora
  const today = new Date();
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const start = new Date(end); start.setDate(start.getDate() - 20);
  const f = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  let data = [];
  try {
    data = await fetchJSON(`${SGS(432)}?formato=json&dataInicial=${f(start)}&dataFinal=${f(end)}`);
  } catch (e) { data = []; }
  const valid = (Array.isArray(data) ? data : []).filter(r => parseBRDate(r.data) <= end);
  if (!valid.length) {
    const last = await fetchSGSLast(432); // fallback: último valor publicado
    return { value: last.value, date: last.date };
  }
  const last = valid[valid.length - 1];
  return { value: parseFloat(last.valor), date: last.data };
}

async function fetchFocus(indicador) {
  const filter = `Indicador eq '${indicador}' and baseCalculo eq 0`;
  const url = 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais'
    + '?$top=1000&$format=json&$orderby=' + encodeURIComponent('Data desc')
    + '&$filter=' + encodeURIComponent(filter);
  const json = await fetchJSON(url, 14000);
  const rows = json && json.value;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Focus vazio');
  const latest = rows.reduce((m, r) => (r.Data > m ? r.Data : m), '');
  const map = {};
  for (const r of rows) {
    if (r.Data !== latest) continue;
    if (Number(r.baseCalculo) !== 0) continue;
    const y = parseInt(r.DataReferencia, 10);
    const v = parseFloat(r.Mediana);
    if (Number.isFinite(y) && Number.isFinite(v)) map[y] = v;
  }
  if (!Object.keys(map).length) throw new Error('Focus sem linhas');
  return { map, date: latest };
}

async function loadBCB() {
  const btn = $('#refreshBtn');
  btn.classList.add('loading'); btn.disabled = true;
  const meta = { status: 'loading', fetchedAt: null, liveParts: [], fallbackParts: [] };
  const tasks = [
    ['selicMeta', 'Selic', fetchSelicMeta],
    ['cdi', 'CDI', () => fetchSGSLast(4389)],
    ['ipca12m', 'IPCA 12m', () => fetchSGSLast(13522)],
    ['focusSelic', 'Focus Selic', () => fetchFocus('Selic')],
    ['focusIpca', 'Focus IPCA', () => fetchFocus('IPCA')]
  ];
  const results = await Promise.allSettled(tasks.map(([, , fn]) => fn()));
  const macro = structuredClone(FALLBACK);
  results.forEach((res, i) => {
    const [key, label] = tasks[i];
    if (res.status !== 'fulfilled') { meta.fallbackParts.push(label); return; }
    const v = res.value;
    meta.liveParts.push(label);
    if (key === 'selicMeta') { macro.selicMeta = v.value; macro.selicMetaDate = v.date; }
    if (key === 'cdi') { macro.cdi = v.value; macro.cdiDate = v.date; }
    if (key === 'ipca12m') { macro.ipca12m = v.value; macro.ipca12mDate = v.date.slice(3); }
    if (key === 'focusSelic') { macro.focus.selic = v.map; macro.surveyDate = v.date; }
    if (key === 'focusIpca') { macro.focus.ipca = v.map; macro.surveyDate = v.date; }
  });
  meta.fetchedAt = new Date();
  meta.status = meta.liveParts.length === tasks.length ? 'live' : meta.liveParts.length ? 'partial' : 'fallback';
  state.macro = macro;
  state.meta = meta;
  btn.classList.remove('loading'); btn.disabled = false;
  renderAll();
}

/* ---------- matemática ---------- */
function irRateForDays(days) {
  if (days <= 180) return 0.225;
  if (days <= 360) return 0.20;
  if (days <= 720) return 0.175;
  return 0.15;
}
const validTerm = (t) => isFinite(t) && t >= MIN_YEARS && t <= MAX_YEARS;

function sortedYears(map) {
  return Object.keys(map).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
}

/** Trajetória anual (ano k = 1..N, relativo ao ano do boletim) */
function buildProjection(N) {
  const m = state.macro;
  const baseYear = parseInt(String(m.surveyDate).slice(0, 4), 10) || new Date().getFullYear();
  N = Math.max(1, Math.ceil(N - 1e-9));
  const selicYears = sortedYears(m.focus.selic);
  const ipcaYears = sortedYears(m.focus.ipca);
  const lastSelic = selicYears.length ? m.focus.selic[selicYears[selicYears.length - 1]] : m.selicMeta;
  const lastIpca = ipcaYears.length ? m.focus.ipca[ipcaYears[ipcaYears.length - 1]] : m.ipca12m;
  const spread = Math.max(0, m.selicMeta - m.cdi);

  const selicEnd = (k) => { // meta esperada ao fim do ano k (k=0 = hoje)
    if (k <= 0) return m.selicMeta;
    const year = baseYear + k;
    let val = null;
    for (const y of selicYears) if (y <= year) val = m.focus.selic[y];
    if (val === null && selicYears.length) val = m.focus.selic[selicYears[0]];
    return val === null ? lastSelic : val;
  };
  const ipcaOf = (k) => {
    const year = baseYear + k;
    let val = null;
    for (const y of ipcaYears) if (y <= year) val = m.focus.ipca[y];
    if (val === null && ipcaYears.length) val = m.focus.ipca[ipcaYears[0]];
    return val === null ? lastIpca : val;
  };

  const years = [];
  for (let k = 1; k <= N; k++) {
    const selicAvg = (selicEnd(k - 1) + selicEnd(k)) / 2;
    const cdiFocus = Math.max(0, selicAvg - spread);
    const cdi = state.cdiMode === 'focus' ? cdiFocus : state.cdiMode === 'const' ? m.cdi : state.cdiManual;
    const ipcaFocus = ipcaOf(k);
    const ipca = state.ipcaMode === 'focus' ? ipcaFocus : state.ipcaMode === 'const' ? m.ipca12m : state.ipcaManual;
    years.push({ k, calendarYear: baseYear + k, selicEndFocus: selicEnd(k), cdiFocus, cdi, ipcaFocus, ipca });
  }
  return { years, baseYear, spread, N };
}

/** Segmentos anuais que cobrem exatamente `t` anos (último segmento pode ser fracionário) */
function segsFor(t, proj) {
  const out = [];
  const n = Math.max(1, Math.ceil(t - 1e-9));
  for (let i = 0; i < n; i++) {
    const len = Math.min(1, t - i);
    if (len > 1e-12) out.push({ len, seg: proj.years[i] });
  }
  return out;
}

/** Média geométrica de uma taxa anual (% a.a.) ao longo de `t` anos da projeção */
function avgRateOver(proj, t, field) {
  let f = 1;
  for (const { len, seg } of segsFor(t, proj)) f *= Math.pow(1 + seg[field] / 100, len);
  return (Math.pow(f, 1 / t) - 1) * 100;
}

function computeAll() {
  const P = state.amount;
  const amountOk = isFinite(P) && P > 0;
  const terms = { cdb: state.cdbYears, pre: state.preYears, ipca: state.ipcaYears };

  // a projeção cobre o maior vencimento válido informado
  let maxT = 7;
  for (const t of Object.values(terms)) if (validTerm(t)) maxT = Math.max(maxT, t);
  const proj = buildProjection(maxT);

  /**
   * Avalia um produto até o vencimento próprio `t`.
   * yearFactor(seg) → fator bruto anual (ex.: 1,1345 para 13,45% a.a.).
   */
  const mk = (key, t, ratePct, exempt, yearFactor) => {
    const valid = amountOk && validTerm(t) && isFinite(ratePct) && ratePct > 0 && ratePct <= 300;
    if (!valid) return { key, valid: false, t };
    let grossF = 1, inflF = 1, cdiF = 1;
    for (const { len, seg } of segsFor(t, proj)) {
      grossF *= Math.pow(yearFactor(seg), len);
      inflF *= Math.pow(1 + seg.ipca / 100, len);
      cdiF *= Math.pow(1 + seg.cdi / 100, len);
    }
    const days = Math.round(t * 365);
    const ir = (exempt || !state.irEnabled) ? 0 : irRateForDays(days);
    const netF = 1 + (1 - ir) * (grossF - 1);
    const grossAA = Math.pow(grossF, 1 / t) - 1;
    const netAA = Math.pow(netF, 1 / t) - 1;
    const inflAvg = Math.pow(inflF, 1 / t) - 1;
    const cdiAvg = Math.pow(cdiF, 1 / t) - 1;
    const realNetAA = (1 + netAA) / (1 + inflAvg) - 1;
    return {
      key, valid: true, t, days, ir, exempt,
      grossF, netF, grossAA, netAA, inflAvg, cdiAvg, realNetAA,
      finalValue: P * netF, irValue: P * (grossF - 1) * ir, profitNet: P * (netF - 1)
    };
  };

  const cdb = mk('cdb', state.cdbYears, state.cdbPct, state.cdbExempt,
    seg => 1 + (seg.cdi * state.cdbPct / 100) / 100);
  const pre = mk('pre', state.preYears, state.preRate, state.preExempt,
    () => 1 + state.preRate / 100);
  const ipca = mk('ipca', state.ipcaYears, state.ipcaRate, state.ipcaExempt,
    seg => (1 + seg.ipca / 100) * (1 + state.ipcaRate / 100));

  const products = { cdb, pre, ipca };
  // ranking: retorno real líquido ao ano (normaliza prazos e inflação diferentes)
  const ranked = Object.values(products).filter(p => p.valid).sort((a, b) => b.realNetAA - a.realNetAA);
  const winnerKey = ranked.length ? ranked[0].key : null;
  const second = ranked[1] || null;
  const tie = ranked.length > 1 && (ranked[0].realNetAA - ranked[1].realNetAA) < 0.0005; // < 0,05 p.p.

  /* Breakevens (% a.a.): taxa média constante que iguala o retorno real líquido anualizado
     dos dois produtos, cada um no seu vencimento. */
  const be = { ipcaVsPre: NaN, cdiVsPre: NaN, ipcaVsCdb: NaN };
  const netAnnual = (p) => Math.pow(p.netF, 1 / p.t); // fator líquido anualizado
  const solveInflation = (targetAnnualNet, ipcaProduct) => {
    // IPCA+ alvo: (1+r)(1+i) = [1 + (G_alvo^t - 1)/(1-ir)]^(1/t)
    const ki = 1 - ipcaProduct.ir;
    const base = 1 + (Math.pow(targetAnnualNet, ipcaProduct.t) - 1) / ki;
    if (!(base > 0)) return NaN;
    return (Math.pow(base, 1 / ipcaProduct.t) / (1 + state.ipcaRate / 100) - 1) * 100;
  };
  if (pre.valid && ipca.valid) be.ipcaVsPre = solveInflation(netAnnual(pre), ipca);
  if (pre.valid && cdb.valid) {
    const targetNet = Math.pow(netAnnual(pre), cdb.t);
    const kc = 1 - cdb.ir;
    const grossTarget = 1 + (targetNet - 1) / kc;
    if (grossTarget > 0 && state.cdbPct > 0) {
      be.cdiVsPre = ((Math.pow(grossTarget, 1 / cdb.t) - 1) / (state.cdbPct / 100)) * 100;
    }
  }
  if (cdb.valid && ipca.valid) be.ipcaVsCdb = solveInflation(netAnnual(cdb), ipca);

  return { amountOk, P, proj, products, ranked, winnerKey, second, tie, be, maxT, terms };
}

/* ---------- rótulos ---------- */
const SHORT = { cdb: 'CDB pós', pre: 'prefixado', ipca: 'IPCA+' };
function productPhrase(key) {
  if (key === 'cdb') return `CDB de ${fmtNum(state.cdbPct, 0, 2)}% do CDI`;
  if (key === 'pre') return `prefixado de ${fmtPct(state.preRate)} ao ano`;
  return `IPCA+ de ${fmtPct(state.ipcaRate)} real ao ano`;
}
function modeLabel(mode, constLabel) {
  return mode === 'focus' ? 'Focus' : mode === 'const' ? constLabel : 'Manual';
}
function pluralAnos(y) { return Math.abs(y - 1) < 1e-9 ? 'ano' : 'anos'; }
function termTxt(t) { return validTerm(t) ? `${fmtNum(t, 0, 2)} ${pluralAnos(t)}` : '—'; }
function tTag(t) { return validTerm(t) ? `${fmtNum(t, 0, 2)}a` : '—'; }

/* ---------- render ---------- */
function renderAll() {
  const r = computeAll();
  renderTicker();
  renderHeroMeta(r);
  renderParamsHints(r);
  renderVerdict(r);
  renderProducts(r);
  renderMacroControls(r);
  renderTable(r);
  renderGauges(r);
  renderSource();
}

function renderTicker() {
  const m = state.macro;
  const baseYear = parseInt(String(m.surveyDate).slice(0, 4), 10) || new Date().getFullYear();
  const ipcaYears = sortedYears(m.focus.ipca);
  const focusYear = baseYear + 1;
  const focusVal = m.focus.ipca[focusYear] ?? (ipcaYears.length ? m.focus.ipca[ipcaYears[ipcaYears.length - 1]] : null);
  const items = [
    { k: 'Selic', v: fmtPct(m.selicMeta), title: `Meta Selic · ref. ${m.selicMetaDate}` },
    { k: 'CDI', v: fmtPct(m.cdi), title: `CDI anualizado · ref. ${m.cdiDate}` },
    { k: 'IPCA 12m', v: fmtPct(m.ipca12m), title: `IPCA acumulado em 12 meses · ref. ${m.ipca12mDate}` }
  ];
  if (focusVal !== null && isFinite(focusVal)) {
    items.push({ k: `Focus ${focusYear}`, v: fmtPct(focusVal), title: `Mediana Focus para o IPCA em ${focusYear} · boletim de ${fmtDateBR(m.surveyDate)}` });
  }
  $('#ticker').innerHTML = items.map(i => `<span class="tick" title="${i.title}"><b>${i.k}</b><span>${i.v}</span></span>`).join('');
}

function renderHeroMeta(r) {
  const m = state.macro;
  const items = [
    `<span><i></i>BCB SGS + Focus · boletim de ${fmtDateBR(m.surveyDate)}</span>`,
    `<span>IR regressivo ${state.irEnabled ? 'por vencimento' : 'desligado'}</span>`
  ];
  $('#heroMeta').innerHTML = items.join('');
}

function renderParamsHints(r) {
  const tVal = (t) => validTerm(t) ? fmtNum(t, 0, 2) : '—';
  const anyTerm = [state.cdbYears, state.preYears, state.ipcaYears].some(validTerm);
  $('#termsSummary').textContent = `${tVal(state.cdbYears)} / ${tVal(state.preYears)} / ${tVal(state.ipcaYears)}${anyTerm ? ' anos' : ''}`;
  const hint = $('#irHint');
  if (!state.irEnabled) {
    hint.textContent = 'IR desconsiderado: a comparação fica pelo rendimento bruto.';
    return;
  }
  const parts = [];
  for (const k of ['cdb', 'pre', 'ipca']) {
    const p = r.products[k];
    if (p.valid) parts.push(`${SHORT[k]} ${p.exempt ? 'isento' : fmtPct(p.ir * 100, 1)}`);
  }
  hint.textContent = parts.length
    ? `Alíquotas por vencimento — ${parts.join(' · ')}.`
    : 'Tabela regressiva conforme o vencimento de cada produto.';
}

function renderVerdict(r) {
  const m = state.macro;
  $('#stamp').innerHTML = `Focus<b>${fmtDateBR(m.surveyDate)}</b>`;
  const title = $('#verdictTitle'), kicker = $('#verdictKicker'), val = $('#verdictValue'), stats = $('#verdictStats'), note = $('#verdictNote');

  if (!r.ranked.length) {
    kicker.textContent = 'Veredito · cenário base';
    title.innerHTML = 'Informe taxas e vencimentos válidos';
    val.innerHTML = '';
    stats.innerHTML = '';
    note.textContent = 'Cada vencimento deve ficar entre 1 e 40 anos, o valor investido precisa ser positivo e as taxas devem ser maiores que zero.';
    return;
  }
  const w = r.products[r.winnerKey];
  const second = r.second;
  if (r.tie && second) {
    kicker.textContent = 'Empate técnico · cenário base';
    title.innerHTML = `Empate entre <strong>${SHORT[w.key]}</strong> e ${SHORT[second.key]}`;
  } else {
    kicker.textContent = 'Veredito · cenário base';
    title.innerHTML = `Vence o <strong>${productPhrase(w.key)}</strong>`;
  }
  const mp = moneyParts(w.finalValue);
  val.innerHTML = `
    <span class="from">${fmtMoney(r.P)} →</span>
    <span class="big">R$ ${mp.int}<small>,${mp.cents}</small></span>
    <span class="unit">líquidos em ${termTxt(w.t)} (vencimento dele)</span>`;

  const margin = second ? (w.realNetAA - second.realNetAA) * 100 : NaN;
  stats.innerHTML = `
    <div><small>Líquido a.a.</small><b>${fmtPct(w.netAA * 100)}</b></div>
    <div><small>Acima do IPCA</small><b class="win">${fmtPct(w.realNetAA * 100, 2, true)}</b></div>
    <div title="Diferença de retorno real líquido ao ano para o 2º colocado"><small>Margem real p/ 2º</small><b>${second ? (r.tie ? 'empate' : fmtPP(margin)) : '—'}</b></div>`;

  const projTxt = state.cdiMode === 'focus' && state.ipcaMode === 'focus'
    ? `Projeções Focus de ${fmtDateBR(m.surveyDate)}.`
    : (state.cdiMode === 'focus' || state.ipcaMode === 'focus')
      ? `Projeções Focus de ${fmtDateBR(m.surveyDate)} para o índice em Focus.`
      : 'CDI e IPCA definidos manualmente.';
  const irTxt = state.irEnabled ? 'IR regressivo conforme o vencimento de cada produto.' : 'Sem desconto de IR.';
  const secondTxt = second ? ` 2º lugar: ${SHORT[second.key]} (${fmtPct(second.realNetAA * 100)} real a.a. líquido, ${termTxt(second.t)}).` : '';
  note.textContent = `Ranking pelo retorno real líquido ao ano, cada produto no seu vencimento. ${projTxt} ${irTxt}${secondTxt}`;
}

function renderProducts(r) {
  const m = state.macro;
  const best = r.ranked.length ? r.ranked[0].realNetAA : null;

  // títulos e dicas
  $('#cdbTitleNum').textContent = isFinite(state.cdbPct) ? `${fmtNum(state.cdbPct, 0, 2)}%` : '—';
  $('#preTitleNum').textContent = isFinite(state.preRate) ? `${fmtNum(state.preRate, 0, 2)}%` : '—';
  $('#ipcaTitleNum').textContent = isFinite(state.ipcaRate) ? `${fmtNum(state.ipcaRate, 0, 2)}%` : '—';

  const pCdb = r.products.cdb, pPre = r.products.pre, pIpca = r.products.ipca;
  $('#cdbHint').innerHTML = pCdb.valid
    ? `Hoje: ${fmtNum(state.cdbPct, 0, 2)}% × CDI ${fmtPct(m.cdi)} = <b>${fmtPct(m.cdi * state.cdbPct / 100)} a.a.</b> bruto.<br>Até o vencimento: CDI médio de ${fmtPct(pCdb.cdiAvg * 100)} → <b>${fmtPct(pCdb.grossAA * 100)} a.a.</b>`
    : 'Informe o percentual do CDI e um vencimento entre 1 e 40 anos.';
  $('#preHint').innerHTML = pPre.valid
    ? `Trava <b>${fmtPct(state.preRate)} a.a.</b> por ${termTxt(pPre.t)} — sem correção pela inflação.`
    : 'Informe a taxa fixa e um vencimento entre 1 e 40 anos.';
  $('#ipcaHint').innerHTML = pIpca.valid
    ? `Taxa real + IPCA médio de ${fmtPct(pIpca.inflAvg * 100)} no prazo (${termTxt(pIpca.t)}) = <b>${fmtPct(pIpca.grossAA * 100)} a.a.</b> nominal bruto.`
    : 'Informe a taxa real e um vencimento entre 1 e 40 anos.';

  for (const key of ['cdb', 'pre', 'ipca']) {
    const p = r.products[key];
    const card = $(`#card-${key}`);
    const box = $(`#res-${key}`);
    card.classList.toggle('winner', r.winnerKey === key && !r.tie && p.valid);
    if (!p.valid) {
      box.innerHTML = `<p class="p-hint" style="min-height:0">Preencha taxa e vencimento válidos para entrar na comparação.</p>`;
      continue;
    }
    const mp = moneyParts(p.finalValue);
    const realCls = p.realNetAA >= 0 ? 'pos' : 'neg';
    const irTxt = !state.irEnabled ? 'Sem IR' : p.exempt ? 'Isento' : fmtPct(p.ir * 100, 1);
    const irTitle = !state.irEnabled
      ? 'IR desligado nos parâmetros'
      : p.exempt
        ? 'Produto isento de IR'
        : `IR retido no resgate: ${fmtMoney(p.irValue)} (alíquota de ${fmtPct(p.ir * 100, 1)}, ${p.days} dias)`;
    const barW = best !== null && best > 0 ? clamp((p.realNetAA / best) * 100, 2, 100) : 0;
    box.innerHTML = `
      <div class="p-final">
        <div>
          <small>Valor líquido em ${termTxt(p.t)}</small>
          <div class="money">R$ ${mp.int}<small>,${mp.cents}</small></div>
        </div>
      </div>
      <div class="p-stats">
        <div class="p-stat"><small>Bruto a.a.</small><b>${fmtPct(p.grossAA * 100)}</b></div>
        <div class="p-stat"><small>Líquido a.a.</small><b>${fmtPct(p.netAA * 100)}</b></div>
        <div class="p-stat"><small>Acima do IPCA</small><b class="${realCls}">${fmtPct(p.realNetAA * 100, 2, true)}</b></div>
        <div class="p-stat"><small>IR retido</small><b title="${irTitle}">${irTxt}</b></div>
      </div>
      <div class="p-bar" title="Retorno real líquido em relação ao melhor do cenário"><i style="width:${barW.toFixed(1)}%"></i></div>`;
  }
}

function renderMacroControls(r) {
  const m = state.macro;
  const maxT = r.maxT;

  $('#cdiManualWrap').classList.toggle('show', state.cdiMode === 'manual');
  $('#ipcaManualWrap').classList.toggle('show', state.ipcaMode === 'manual');
  $('#macroSub').textContent = `Médias esperadas ao longo do vencimento de cada produto — ano 1 = ${r.proj.baseYear + 1}.`;

  // CDI (resumo pelo maior vencimento; cada cartão mostra a média do próprio prazo)
  if (state.cdiMode === 'focus') {
    const avg = avgRateOver(r.proj, maxT, 'cdi');
    $('#cdiRead').innerHTML = `<b>${fmtPct(avg)}</b> a.a. de CDI médio projetado em ${termTxt(maxT)} <span class="ctrl-note">(maior vencimento)</span>`;
    const selicYears = sortedYears(m.focus.selic);
    const firstY = selicYears.length ? selicYears[0] : r.proj.baseYear + 1;
    const lastY = selicYears.length ? selicYears[selicYears.length - 1] : r.proj.baseYear + 1;
    $('#cdiHint').textContent = `Selic parte de ${fmtPct(m.selicMeta)} hoje, segue as medianas Focus (${fmtPct(m.focus.selic[firstY])} em ${firstY} até ${fmtPct(m.focus.selic[lastY])} em ${lastY}) e é interpolada ano a ano; o CDI é a Selic menos o spread atual de ${fmtNum(r.proj.spread, 2, 2)} p.p. Cada cartão usa a média do próprio vencimento.`;
  } else if (state.cdiMode === 'const') {
    $('#cdiRead').innerHTML = `<b>${fmtPct(m.cdi)}</b> a.a. de CDI constante`;
    $('#cdiHint').textContent = `Cenário de estresse: assume o CDI de hoje (${fmtPct(m.cdi)} a.a.) durante todo o prazo, sem queda da Selic.`;
  } else {
    $('#cdiRead').innerHTML = `<b>${fmtPct(state.cdiManual)}</b> a.a. de CDI médio informado`;
    $('#cdiHint').textContent = 'Use para testar sua própria expectativa de CDI médio ao ano.';
  }

  // IPCA
  const ipcaYears = sortedYears(m.focus.ipca);
  if (state.ipcaMode === 'focus') {
    const avg = avgRateOver(r.proj, maxT, 'ipca');
    $('#ipcaRead').innerHTML = `<b>${fmtPct(avg)}</b> a.a. de IPCA médio projetado em ${termTxt(maxT)} <span class="ctrl-note">(maior vencimento)</span>`;
    const lastY = ipcaYears.length ? ipcaYears[ipcaYears.length - 1] : r.proj.baseYear + 1;
    const list = ipcaYears.filter(y => y > r.proj.baseYear).map(y => `${y}: ${fmtPct(m.focus.ipca[y])}`).join(' · ');
    $('#ipcaModeHint').textContent = `Medianas Focus — ${list}. Depois de ${lastY}, mantém ${fmtPct(m.focus.ipca[lastY])} ao ano. Cada cartão usa a média do próprio vencimento.`;
  } else if (state.ipcaMode === 'const') {
    $('#ipcaRead').innerHTML = `<b>${fmtPct(m.ipca12m)}</b> a.a. (IPCA 12 meses até ${m.ipca12mDate})`;
    $('#ipcaModeHint').textContent = `Repete o IPCA acumulado em 12 meses (${fmtPct(m.ipca12m)} até ${m.ipca12mDate}) por todos os anos de cada vencimento.`;
  } else {
    $('#ipcaRead').innerHTML = `<b>${fmtPct(state.ipcaManual)}</b> a.a. de IPCA médio informado`;
    $('#ipcaModeHint').textContent = 'Use para testar sua própria expectativa de inflação média ao ano.';
  }
}

function renderTable(r) {
  const m = state.macro;
  const rows = r.proj.years.map(seg => {
    const cdbRate = seg.cdi * state.cdbPct / 100;
    const ipcaNom = ((1 + seg.ipca / 100) * (1 + state.ipcaRate / 100) - 1) * 100;
    return `<tr>
      <td class="yr">${seg.calendarYear}<small>ano ${seg.k}</small></td>
      <td>${fmtPct(seg.selicEndFocus)}</td>
      <td class="cdi">${fmtPct(seg.cdi)}</td>
      <td class="ipca">${fmtPct(seg.ipca)}</td>
      <td>${fmtPct(cdbRate)}</td>
      <td>${fmtPct(ipcaNom)}</td>
    </tr>`;
  }).join('');
  $('#projBody').innerHTML = rows || `<tr><td colspan="6">Sem dados de projeção.</td></tr>`;

  const selicYears = sortedYears(m.focus.selic), ipcaYears = sortedYears(m.focus.ipca);
  const lastSelic = selicYears.length ? m.focus.selic[selicYears[selicYears.length - 1]] : m.selicMeta;
  const lastIpca = ipcaYears.length ? m.focus.ipca[ipcaYears[ipcaYears.length - 1]] : m.ipca12m;
  const pieces = [];
  pieces.push(`Prefixado: <b>${fmtPct(state.preRate)}</b> em todos os anos. CDB bruto = CDI × <b>${fmtNum(state.cdbPct, 0, 2)}%</b>. IPCA+ nominal = (1 + IPCA) × (1 + <b>${fmtPct(state.ipcaRate)}</b>) − 1.`);

  const bits = [];
  const pCdb = r.products.cdb, pPre = r.products.pre, pIpca = r.products.ipca;
  if (pCdb.valid) bits.push(`CDB (${termTxt(pCdb.t)}): CDI médio ${fmtPct(pCdb.cdiAvg * 100)} e IPCA médio ${fmtPct(pCdb.inflAvg * 100)}`);
  if (pPre.valid) bits.push(`prefixado (${termTxt(pPre.t)}): IPCA médio ${fmtPct(pPre.inflAvg * 100)}`);
  if (pIpca.valid) bits.push(`IPCA+ (${termTxt(pIpca.t)}): IPCA médio ${fmtPct(pIpca.inflAvg * 100)}`);
  if (bits.length) pieces.push(`Médias no prazo de cada produto — ${bits.join('; ')}.`);

  const tail = [];
  if (state.cdiMode === 'focus' && selicYears.length) tail.push(`depois de ${selicYears[selicYears.length - 1]}, a Selic repete a última mediana (${fmtPct(lastSelic)})`);
  if (state.ipcaMode === 'focus' && ipcaYears.length) tail.push(`depois de ${ipcaYears[ipcaYears.length - 1]}, o IPCA repete a última mediana (${fmtPct(lastIpca)})`);
  if (tail.length) pieces.push(`${tail[0][0].toUpperCase() + tail[0].slice(1)}${tail[1] ? '; ' + tail[1] : ''}.`);
  if (state.cdiMode !== 'focus') pieces.push('A coluna CDI usa o valor definido em Premissas; a coluna Selic é só referência do Focus.');
  pieces.push('Anos fracionários são proporcionais ao vencimento de cada produto.');
  $('#projFoot').innerHTML = pieces.join(' ');
}

function renderGauges(r) {
  const box = $('#gauges');
  const { cdb, pre, ipca } = r.products;
  const specs = [];

  if (pre.valid && ipca.valid && isFinite(r.be.ipcaVsPre)) {
    specs.push({
      tag: `IPCA+ (${tTag(ipca.t)}) × Prefixado (${tTag(pre.t)})`,
      low: 'Prefixado', high: 'IPCA+',
      lowColor: 'var(--sienna)', highColor: 'var(--emerald)',
      subject: 'IPCA médio',
      sentence: `O <b>IPCA+</b> só vence com IPCA médio acima de <b>${fmtPct(r.be.ipcaVsPre)}</b> a.a.`,
      be: r.be.ipcaVsPre,
      proj: ipca.inflAvg * 100,
      projLabel: modeLabel(state.ipcaMode, '12 meses'),
      projFoot: `Projeção: ${fmtPct(ipca.inflAvg * 100)} a.a. no prazo do IPCA+ (${termTxt(ipca.t)})`
    });
  }
  if (pre.valid && cdb.valid && isFinite(r.be.cdiVsPre)) {
    specs.push({
      tag: `CDB pós (${tTag(cdb.t)}) × Prefixado (${tTag(pre.t)})`,
      low: 'Prefixado', high: 'CDB pós',
      lowColor: 'var(--sienna)', highColor: 'var(--cobalt)',
      subject: 'CDI médio',
      sentence: `O <b>CDB pós</b> só vence com CDI médio acima de <b>${fmtPct(r.be.cdiVsPre)}</b> a.a.`,
      be: r.be.cdiVsPre,
      proj: cdb.cdiAvg * 100,
      projLabel: modeLabel(state.cdiMode, 'Constante'),
      projFoot: `Projeção: ${fmtPct(cdb.cdiAvg * 100)} a.a. no prazo do CDB (${termTxt(cdb.t)})`
    });
  }
  if (cdb.valid && ipca.valid && isFinite(r.be.ipcaVsCdb)) {
    specs.push({
      tag: `IPCA+ (${tTag(ipca.t)}) × CDB pós (${tTag(cdb.t)})`,
      low: 'CDB pós', high: 'IPCA+',
      lowColor: 'var(--cobalt)', highColor: 'var(--emerald)',
      subject: 'IPCA médio',
      sentence: `Com o CDI do cenário, o <b>IPCA+</b> só vence o CDB com IPCA médio acima de <b>${fmtPct(r.be.ipcaVsCdb)}</b> a.a.`,
      be: r.be.ipcaVsCdb,
      proj: ipca.inflAvg * 100,
      projLabel: modeLabel(state.ipcaMode, '12 meses'),
      projFoot: `Projeção: ${fmtPct(ipca.inflAvg * 100)} a.a. no prazo do IPCA+ (${termTxt(ipca.t)})`
    });
  }

  if (!specs.length) {
    box.innerHTML = `<div class="gauge"><p class="g-foot">Preencha ao menos dois produtos com taxas e vencimentos válidos para ver as réguas de equilíbrio.</p></div>`;
    return;
  }

  box.innerHTML = specs.map(g => {
    const lo0 = Math.min(g.proj, g.be), hi0 = Math.max(g.proj, g.be);
    const pad = Math.max((hi0 - lo0) * 0.35, 0.6);
    const lo = Math.max(0, lo0 - pad);
    const hi = hi0 + pad;
    const pct = (v) => clamp(((v - lo) / (hi - lo)) * 100, 6, 94);
    const bePct = pct(g.be), prPct = pct(g.proj);
    const diff = g.proj - g.be;
    const highWins = diff > 0.02;
    const lowWins = diff < -0.02;
    const cls = Math.abs(diff) <= 0.02 ? 'neutral' : highWins ? 'ok' : 'warn';
    const deltaLabel = Math.abs(diff) <= 0.02 ? 'No equilíbrio' : highWins ? 'Folga' : 'Falta';
    const deltaVal = Math.abs(diff) <= 0.02 ? '≈ 0 p.p.' : fmtPP(diff);
    const outcome = highWins
      ? `${g.high} vence no cenário por ${fmtPP(diff)} de ${g.subject.toLowerCase()}`
      : lowWins
        ? `${g.low} vence no cenário; faltam ${fmtPP(diff)} de ${g.subject.toLowerCase()} para ${g.high} virar`
        : `Cenário praticamente no ponto de equilíbrio`;
    const edgeCls = (p) => p < 18 ? ' edge-l' : p > 82 ? ' edge-r' : '';
    return `<div class="gauge" style="--low:${g.lowColor};--high:${g.highColor};--proj:var(--gold)">
      <div class="gauge-head">
        <div>
          <span class="g-tag"><i></i>${g.tag}</span>
          <h3>${g.sentence}</h3>
        </div>
        <div class="g-delta ${cls}" title="${outcome}">
          <small>${deltaLabel}</small><b>${deltaVal}</b>
        </div>
      </div>
      <div class="ruler" role="img" aria-label="${g.sentence.replace(/<[^>]+>/g, '')} Projeção: ${fmtPct(g.proj)}. Equilíbrio: ${fmtPct(g.be)}.">
        <div class="ruler-track">
          <div class="ruler-zone low" style="width:${bePct}%"></div>
          <div class="ruler-zone high" style="width:${100 - bePct}%"></div>
        </div>
        <div class="ruler-mark be${edgeCls(bePct)}" style="left:${bePct}%">
          <span class="flag">equilíbrio ${fmtPct(g.be)}</span>
          <span class="stem"></span>
        </div>
        <div class="ruler-mark proj${edgeCls(prPct)}" style="left:${prPct}%">
          <span class="dot"></span>
          <span class="flag">${g.projLabel} ${fmtPct(g.proj)}</span>
        </div>
      </div>
      <div class="g-foot">
        <span class="side-low">◀ ${g.low} vence</span>
        <span>${g.projFoot}</span>
        <span class="side-high">${g.high} vence ▶</span>
      </div>
    </div>`;
  }).join('');
}

function renderSource() {
  const m = state.meta, mac = state.macro;
  const el = $('#sourceStatus');
  const label = $('#refreshLabel');
  if (m.status === 'loading') {
    el.textContent = 'Consultando o Banco Central…';
    el.title = '';
    label.textContent = 'Consultando…';
    return;
  }
  label.textContent = 'Atualizar BCB';
  const hhmm = m.fetchedAt ? m.fetchedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  if (m.status === 'live') {
    el.textContent = `Dados ao vivo do BCB · ${hhmm}`;
    el.title = `SGS 432/4389/13522 e Focus consultados em ${m.fetchedAt.toLocaleString('pt-BR')}. Boletim Focus de ${fmtDateBR(mac.surveyDate)}.`;
  } else if (m.status === 'partial') {
    el.textContent = `BCB parcial (${m.liveParts.length}/5) · snapshot no restante`;
    el.title = `Ao vivo: ${m.liveParts.join(', ')}. Snapshot local: ${m.fallbackParts.join(', ')}.`;
  } else {
    el.textContent = `BCB indisponível · snapshot local de ${fmtDateBR(mac.surveyDate)}`;
    el.title = `Não foi possível consultar as APIs do BCB (SGS e Olinda). Valores do snapshot local: Selic ${mac.selicMetaDate}, CDI ${mac.cdiDate}, IPCA ${mac.ipca12mDate}, Focus ${mac.surveyDate}.`;
  }
}

/* ---------- eventos ---------- */
function init() {
  const bindNum = (id, key, opts = {}) => {
    const el = $(id);
    el.addEventListener('input', () => {
      const v = opts.amount ? parseAmount(el.value) : parseNum(el.value);
      state[key] = v;
      renderAll();
    });
    el.addEventListener('blur', () => {
      let v = opts.amount ? parseAmount(el.value) : parseNum(el.value);
      if (!isFinite(v)) v = opts.fallback;
      if (opts.min !== undefined) v = clamp(v, opts.min, opts.max);
      state[key] = v;
      el.value = opts.amount ? fmtNum(v, 0, 0) : fmtNum(v, 0, opts.decimals ?? 2);
      renderAll();
    });
  };
  bindNum('#amount', 'amount', { amount: true, fallback: 10000, min: 1, max: 1e12 });
  bindNum('#cdbPct', 'cdbPct', { fallback: 100, min: 0.1, max: 300, decimals: 2 });
  bindNum('#cdbYears', 'cdbYears', { fallback: 7, min: MIN_YEARS, max: MAX_YEARS, decimals: 2 });
  bindNum('#preRate', 'preRate', { fallback: 14.97, min: 0.1, max: 300, decimals: 2 });
  bindNum('#preYears', 'preYears', { fallback: 7, min: MIN_YEARS, max: MAX_YEARS, decimals: 2 });
  bindNum('#ipcaRate', 'ipcaRate', { fallback: 7.25, min: 0.1, max: 100, decimals: 2 });
  bindNum('#ipcaYears', 'ipcaYears', { fallback: 7, min: MIN_YEARS, max: MAX_YEARS, decimals: 2 });
  bindNum('#cdiManual', 'cdiManual', { fallback: 11, min: 0, max: 100, decimals: 2 });
  bindNum('#ipcaManual', 'ipcaManual', { fallback: 4.5, min: -5, max: 100, decimals: 2 });

  $('#irEnabled').addEventListener('change', (e) => { state.irEnabled = e.target.checked; renderAll(); });
  $('#cdbExempt').addEventListener('change', (e) => { state.cdbExempt = e.target.checked; renderAll(); });
  $('#preExempt').addEventListener('change', (e) => { state.preExempt = e.target.checked; renderAll(); });
  $('#ipcaExempt').addEventListener('change', (e) => { state.ipcaExempt = e.target.checked; renderAll(); });

  $$('input[name="cdiMode"]').forEach(radio => radio.addEventListener('change', (e) => {
    if (e.target.checked) { state.cdiMode = e.target.value; renderAll(); }
  }));
  $$('input[name="ipcaMode"]').forEach(radio => radio.addEventListener('change', (e) => {
    if (e.target.checked) { state.ipcaMode = e.target.value; renderAll(); }
  }));

  $('#refreshBtn').addEventListener('click', loadBCB);

  // estado inicial: renderiza com o snapshot e já busca dados ao vivo
  renderAll();
  loadBCB();
}

document.addEventListener('DOMContentLoaded', init);
