/* 美债收益率曲线推演看板 - 前端渲染
 * 数据入口：data/data.json（由 scripts/fetch.py 生成）
 * 阈值为本看板自设规则，非付鹏原话。
 */
"use strict";

const $ = (s) => document.querySelector(s);

const STAGES = [
  {
    key: "s1", name: "阶段1 · 高温蒸桑拿 · 熊平",
    desc: "绝对利率已在高位，OIS 定价的核心不是加息多快，而是高位停留多久。短端随政策预期抬升，10Y-2Y 大幅收窄。",
    conds: [
      ["政策利率高位", "目标上限 {target}%，阈值 ≥3.75%", (d) => d.target != null && d.target >= 3.75],
      ["曲线走平", "10Y-2Y 5日均值 {s102_5d}bp，阈值 <+25bp", (d) => d.s102_5d != null && d.s102_5d < 25],
    ],
    falsify: "OIS/2Y 在无压力下快速转鸽；政策目标上限明显下调",
  },
  {
    key: "s2", name: "阶段2 · 期限溢价熊陡",
    desc: "ON RRP 缓冲耗尽、财政供给由私人部门承接，期限溢价不回落。熊平之后长端先动：30Y-10Y 拒绝收窄并意外上行，压力真正累积。",
    conds: [
      ["30Y-10Y 20日扩大 ≥15bp", "当前 {ds20}bp", (d) => d.ds20 != null && d.ds20 >= 15],
      ["30Y 20日上行 ≥10bp", "当前 {d30}bp", (d) => d.d30 != null && d.d30 >= 10],
      ["30Y-10Y 水平 >50bp", "当前 {ds}bp", (d) => d.ds != null && d.ds > 50],
      ["期限溢价不回落", "期限溢价 {tp}%，20日变化 {dtp}bp", (d) => !(d.dtpi != null && d.dtpi <= -20)],
    ],
    falsify: "期限溢价明显回落；30Y-10Y 因长端下行而收窄",
  },
  {
    key: "s3", name: "阶段3 · 信用传导 · 挤压预警",
    desc: "风险先从 CCC 等最低评级冒头，沿评级阶梯向 B、BB 迁移，最后跨过 BBB 投资级边界。看阶梯差 BB-BBB / B-BB 是否扩大、BB 是否同步走阔；CCC 单点极端只算早期预警。",
    conds: [
      ["BB OAS ≥3.00%", "当前 {bb}%", (d) => d.bb != null && d.bb >= 3.0],
      ["BB 20日扩大 ≥50bp", "当前 {dbb}bp", (d) => d.dbb != null && d.dbb >= 50],
      ["HY 同步走阔 ≥25bp", "HY {hy}%，20日 {dhy}bp", (d) => d.dhy != null && d.dhy >= 25],
      ["BB-BBB 20日扩大 ≥25bp", "BB-BBB {bbb}bp，20日 {dbbb}bp（投机级门槛传导）", (d) => d.dbbb != null && d.dbbb >= 25],
      ["B-BB 20日扩大 ≥25bp", "B-BB {bubb}bp，20日 {dbubb}bp（高收益内部迁移）", (d) => d.dbubb != null && d.dbubb >= 25],
      ["CCC 早期预警", "CCC {ccc}%（≥10% 或20日≥+100bp 为预警，不算全面传导）", (d) => (d.ccc != null && d.ccc >= 10) || (d.dccc != null && d.dccc >= 100)],
    ],
    falsify: "BB/HY 利差回落至前期低位；CCC 收敛且 BB 不动",
  },
  {
    key: "s4", name: "阶段4 · 流动性休克 · 踩踏",
    desc: "信用大规模传导、套利交易踩踏、美元流动性骤紧。五项休克指标至少三项同时触发才确认。",
    conds: [
      ["HY OAS ≥6%", "当前 {hy}%", (d) => d.hy != null && d.hy >= 6],
      ["BB OAS ≥4%", "当前 {bb}%", (d) => d.bb != null && d.bb >= 4],
      ["MOVE ≥120", "当前 {move}", (d) => d.move != null && d.move >= 120],
      ["VIX ≥35", "当前 {vix}", (d) => d.vix != null && d.vix >= 35],
      ["SOFR-IORB ≥10bp 持续", "当前 {si}bp，近5日达标 {sid} 日", (d) => d.si != null && d.si >= 10],
    ],
    falsify: "休克指标回落至一项以下且信用利差收敛",
    need3of5: true,
  },
  {
    key: "s5", name: "阶段5 · 牛陡 · 急救降息",
    desc: "流动性冲击倒逼美联储转向：短端快速下行，10Y-2Y 由短端下行大幅走陡，降息开启。付鹏估计至少 2027 年二、三季度之后。",
    conds: [
      ["2Y 20日下行 ≥50bp", "当前 {d2}bp", (d) => d.d2 != null && d.d2 <= -50],
      ["10Y-2Y 20日扩大 ≥40bp", "当前 {d102}bp", (d) => d.d102 != null && d.d102 >= 40],
      ["美联储实际降息", "目标上限20日变化 {dt}bp", (d) => d.dt != null && d.dt <= -25],
    ],
    falsify: "2Y 下行后迅速反弹；降息定价不兑现且信用压力消退（软着陆）",
  },
];

const LADDER = [
  { title: "1. 尾部已爆 · CCC", oas: "ccc", chg: "cccChg20", step: "CCC-B", stepVal: "cccB", stepChg: "cccBChg20" },
  { title: "2. 向 B 迁移", oas: "b", chg: "bChg20", step: "B-BB", stepVal: "bBb", stepChg: "bBbChg20" },
  { title: "3. 向 BB 迁移", oas: "bb", chg: "bbChg20", step: "BB-BBB", stepVal: "bbBbb", stepChg: "bbBbbChg20" },
  { title: "4. 跨 BBB 边界", oas: "bbb", chg: "bbbChg20", step: "HY-IG", stepVal: "hyIg", stepChg: "hyIgChg20" },
];

const LOGIC =
  "高利率中枢下“longer not faster” → ON RRP 缓冲耗尽、私人部门承接财政供给 → 期限溢价不回落 → " +
  "先熊平、再期限溢价熊陡 → 信用由 CCC 向 BB 传导 → 套息踩踏 / 美元基差跳水 / 流动性紧缺 → " +
  "短端下行牛陡 → 倒逼美联储降息（急救）。付鹏时间窗：2027Q1 看熊平转熊陡，牛陡/降息至少 2027Q2–Q3 后。";

const FOOTNOTE =
  "<b>数据源：</b>美国财政部每日票面收益率曲线、FRED fredgraph（信用 OAS、期限溢价、资产负债表、政策利率等，失败时逐条标注）、CBOE（VIX）、Yahoo Finance（MOVE）。<br>" +
  "<b>指标口径：</b>信用利差用 ICE BofA OAS（FRED），不用「高收益债收益率 − 10Y」口径——OAS 剔除了内嵌期权与期限错配，更纯粹反映信用风险，且 FRED 免 key 可自动抓取。" +
  "MOVE 为国债收益率隐含波动（债市 VIX），是休克/踩踏确认指标、不是信用传导指标（&lt;80 平静 / 80–120 正常偏高 / &gt;120 压力 / &gt;160 危机）。" +
  "阶梯差由 OAS 逐日相减自算：BB-BBB 看压力是否跨投机级门槛（堕落天使边界），B-BB 看高收益内部质量迁移，CCC-B 看尾部压力，HY-IG 看投机级与投资级的整体分化。<br>" +
  "阶段阈值为<b>看板自设规则，非付鹏原话</b>；本页为其推演的监控工具，不构成投资建议。";

/* ---------- 工具 ---------- */
const bp = (a, b) => (a == null || b == null ? null : (a - b) * 100);
const fmt = (v, d = 2) => (v == null || !isFinite(v) ? "—" : v.toFixed(d));
const signed = (v, d = 0) => {
  if (v == null || !isFinite(v)) return "—";
  const s = v > 0 ? "+" : v < 0 ? "" : "";
  return s + v.toFixed(d);
};
const clsOf = (v) => (v == null ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat");
const val = (k) => (D[k] == null ? null : D[k]);
const last = (id) => {
  const s = DATA.series[id];
  return s && s.latest ? s.latest[1] : null;
};
const chgOf = (id, n) => {
  const s = DATA.series[id];
  if (!s) return null;
  const ref = n === 5 ? s.prev5 : s.prev20;
  if (!ref || !s.latest) return null;
  return s.latest[1] - ref[1];
};

/* ---------- 构建派生指标 ---------- */
let D = {};
function buildDerived() {
  const c = DATA.curve || {};
  const dates = Object.keys(c).sort();
  const g = (id) => last(id);
  const cd = (t10, t2) => {
    let r = null;
    for (let i = dates.length - 1; i >= 0; i--) {
      const p = c[dates[i]];
      if (p[t10] != null && p[t2] != null) { r = dates[i]; break; }
    }
    return r;
  };
  const d2 = cd("10 Yr", "2 Yr"), d30 = cd("30 Yr", "10 Yr");

  // 曲线点位的历史（用于 5 日均值与 20 日变化）
  const series10 = [], series2 = [], series30 = [];
  for (const d of dates) {
    if (c[d]["10 Yr"] != null) series10.push([d, c[d]["10 Yr"]]);
    if (c[d]["2 Yr"] != null) series2.push([d, c[d]["2 Yr"]]);
    if (c[d]["30 Yr"] != null) series30.push([d, c[d]["30 Yr"]]);
  }
  const spread102 = series10.map((x, i) => [x[0], x[1] - (series2.find((y) => y[0] === x[0])?.[1] ?? NaN)]);
  const spread3010 = series30.map((x, i) => [x[0], x[1] - (series10.find((y) => y[0] === x[0])?.[1] ?? NaN)]);

  const mean = (arr, key, n) => {
    const vals = arr.slice(-n).map((x) => x[key]).filter((v) => isFinite(v));
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };

  const s102 = [], s3010 = [];
  for (const d of dates) {
    if (c[d]["10 Yr"] != null && c[d]["2 Yr"] != null) s102.push([d, c[d]["10 Yr"] - c[d]["2 Yr"]]);
    if (c[d]["30 Yr"] != null && c[d]["10 Yr"] != null) s3010.push([d, c[d]["30 Yr"] - c[d]["10 Yr"]]);
  }

  D = {
    target: g("DFEDTARU"),
    effr: g("EFFR"),
    sofr: g("SOFR"),
    iorb: g("IORB"),
    move: g("MOVE"),
    vix: g("VIXCLS"),
    tp: g("THREEFYTP10"),
    ig: g("BAMLC0A0CM"),
    bbb: g("BAMLC0A4CBBB"),
    bb: g("BAMLH0A1HYBB"),
    b: g("BAMLH0A2HYB"),
    ccc: g("BAMLH0A3HYC"),
    hy: g("BAMLH0A0HYM2"),
    dt2: chgOf("DGS2", 20),
    dt30: chgOf("DGS30", 20),
    dtTarget: chgOf("DFEDTARU", 20),
    tpChg20: chgOf("THREEFYTP10", 20),
  };
  D.s102 = s102.length ? s102[s102.length - 1][1] : null;
  D.s3010 = s3010.length ? s3010[s3010.length - 1][1] : null;
  D.s102_5d = (() => {
    const v = s102.slice(-5).map((x) => x[1]);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length * 100 : null;
  })();
  D.d_s102 = s102.length >= 21 ? (s102[s102.length - 1][1] - s102[s102.length - 21][1]) * 100 : null;
  D.d_s3010 = s3010.length >= 21 ? (s3010[s3010.length - 1][1] - s3010[s3010.length - 21][1]) * 100 : null;
  D.sofrIorb = D.sofr != null && D.iorb != null ? D.sofr - D.iorb : null;

  // 阶梯差
  const st = (a, b) => (a != null && b != null ? a - b : null);
  D.bbBbb = st(D.bb, D.bbb);
  D.bBb = st(D.b, D.bb);
  D.cccB = st(D.ccc, D.b);
  D.cccBb = st(D.ccc, D.bb);
  D.hyIg = st(D.hy, D.ig);

  // 阶梯差的 20 日变化：用各自 OAS 的 20 日变化相减
  D.bbBbbChg20 = (chgOf("BAMLH0A1HYBB", 20) != null && chgOf("BAMLC0A4CBBB", 20) != null)
    ? chgOf("BAMLH0A1HYBB", 20) - chgOf("BAMLC0A4CBBB", 20) : null;
  D.bBbChg20 = (chgOf("BAMLH0A2HYB", 20) != null && chgOf("BAMLH0A1HYBB", 20) != null)
    ? chgOf("BAMLH0A2HYB", 20) - chgOf("BAMLH0A1HYBB", 20) : null;
  D.cccBChg20 = (chgOf("BAMLH0A3HYC", 20) != null && chgOf("BAMLH0A2HYB", 20) != null)
    ? chgOf("BAMLH0A3HYC", 20) - chgOf("BAMLH0A2HYB", 20) : null;
  D.cccBbChg20 = (chgOf("BAMLH0A3HYC", 20) != null && chgOf("BAMLH0A1HYBB", 20) != null)
    ? chgOf("BAMLH0A3HYC", 20) - chgOf("BAMLH0A1HYBB", 20) : null;
  D.hyIgChg20 = (chgOf("BAMLH0A0HYM2", 20) != null && chgOf("BAMLC0A0CM", 20) != null)
    ? chgOf("BAMLH0A0HYM2", 20) - chgOf("BAMLC0A0CM", 20) : null;

  // OAS 的 20 日变化
  D.bbChg20 = chgOf("BAMLH0A1HYBB", 20);
  D.bChg20 = chgOf("BAMLH0A2HYB", 20);
  D.cccChg20 = chgOf("BAMLH0A3HYC", 20);
  D.bbbChg20 = chgOf("BAMLC0A4CBBB", 20);
  D.hyChg20 = chgOf("BAMLH0A0HYM2", 20);

  // SOFR-IORB 近 5 日达标天数
  const si = (DATA.series["SOFR"]?.rows || []).map(([d, v]) => [d, v]);
  const iorb = Object.fromEntries((DATA.series["IORB"]?.rows || []).map(([d, v]) => [d, v]));
  let sid = 0, checked = 0;
  for (let i = si.length - 1; i >= 0 && checked < 5; i--) {
    const iv = iorb[si[i][0]];
    if (iv != null) { checked++; if ((si[i][1] - iv) * 100 >= 10) sid++; }
  }
  D.sofrIorbDays = sid;

  D._dates = dates;
  D._curve = c;
  D._s102 = s102;
  D._s3010 = s3010;
}

/* ---------- 阶段判定 ---------- */
function judgeStages() {
  const out = [];
  for (const st of STAGES) {
    const r2 = (x) => (x == null ? null : Math.round(x));
    const vals = {
      target: D.target, s102_5d: r2(D.s102_5d),
      v: r2(D.s102 != null ? D.s102 * 100 : null),
      s102bp: r2(D.s102 != null ? D.s102 * 100 : null),
      tp: D.tp, dtp: r2(D.tpChg20 != null ? D.tpChg20 * 100 : null),
      dtpi: D.tpChg20 != null ? D.tpChg20 * 100 : null,
      bb: D.bb, dbb: r2(D.bbChg20 != null ? D.bbChg20 * 100 : null),
      hy: D.hy, dhy: r2(D.hyChg20 != null ? D.hyChg20 * 100 : null),
      bbb: r2(D.bbBbb != null ? D.bbBbb * 100 : null),
      dbbb: r2(D.bbBbbChg20 != null ? D.bbBbbChg20 * 100 : null),
      bubb: r2(D.bBb != null ? D.bBb * 100 : null),
      dbubb: r2(D.bBbChg20 != null ? D.bBbChg20 * 100 : null),
      ccc: D.ccc, dccc: r2(D.cccChg20 != null ? D.cccChg20 * 100 : null),
      d30: r2(D.dt30 != null ? D.dt30 * 100 : null),
      ds: r2(D.s3010 != null ? D.s3010 * 100 : null),
      ds20: r2(D.d_s3010), d102: r2(D.d_s102),
      move: D.move, vix: D.vix,
      si: r2(D.sofrIorb != null ? D.sofrIorb * 100 : null),
      sid: D.sofrIorbDays,
      d2: r2(D.dt2 != null ? D.dt2 * 100 : null),
      dt: r2(D.dtTarget != null ? D.dtTarget * 100 : null),
    };
    // 阶段2/3 的条件函数用 vals[key] 直接取数（不依赖位置参数），此处传全量键值
    const hits = st.conds.map(([, , fn]) => {
      try { return !!fn(vals, vals.v); } catch { return false; }
    });
    let triggered = hits.every(Boolean);
    if (st.need3of5) triggered = hits.filter(Boolean).length >= 3;
    out.push({ ...st, hits, triggered });
  }
  return out;
}

/* ---------- 渲染 ---------- */
function kpiCard(label, value, unit, delta, deltaUnit, invert) {
  const showDelta = delta != null && isFinite(delta);
  let dc = clsOf(delta);
  if (invert && delta != null) dc = delta > 0 ? "down" : delta < 0 ? "up" : "flat";
  return `<div class="kpi"><div class="lbl">${label}</div>
    <div class="val">${value}<small>${unit || ""}</small></div>
    ${showDelta ? `<div class="lbl ${dc}">20日 ${signed(delta)}${deltaUnit || ""}</div>` : ""}</div>`;
}

function renderKpis() {
  const items = [
    ["10Y-2Y", D.s102 != null ? signed(D.s102 * 100) : "—", "bp", D.d_s102, "bp", true],
    ["30Y-10Y", D.s3010 != null ? signed(D.s3010 * 100) : "—", "bp", D.d_s3010, "bp"],
    ["30Y-10Y 20日", D.d_s3010 != null ? signed(D.d_s3010) : "—", "bp", null, "", true],
    ["BB OAS", fmt(D.bb), "%", D.bbChg20 != null ? D.bbChg20 * 100 : null, "bp", true],
    ["CCC OAS", fmt(D.ccc), "%", D.cccChg20 != null ? D.cccChg20 * 100 : null, "bp", true],
    ["BB-BBB 阶梯差", D.bbBbb != null ? fmt(D.bbBbb * 100) : "—", "bp", D.bbBbbChg20 != null ? D.bbBbbChg20 * 100 : null, "bp", true],
    ["B-BB 阶梯差", D.bBb != null ? fmt(D.bBb * 100) : "—", "bp", D.bBbChg20 != null ? D.bBbChg20 * 100 : null, "bp", true],
    ["期限溢价", fmt(D.tp), "%", D.tpChg20 != null ? D.tpChg20 * 100 : null, "bp"],
    ["MOVE", fmt(D.move, 1), "", null, ""],
    ["VIX", fmt(D.vix, 1), "", null, ""],
  ];
  $("#kpis").innerHTML = items.map((x) => kpiCard(...x)).join("");
}

function renderStage(st, activeIdx, isCurrent, nextStage) {
  const condHtml = st.conds.map((c, i) => {
    const txt = String(c[1]).replace(/\{(\w+)\}/g, (_, k) => ({
      v: D.s102 != null ? Math.round(D.s102 * 100) : "—",
      tp: fmt(D.tp), dtp: D.tpChg20 != null ? Math.round(D.tpChg20 * 100) : "—",
      target: fmt(D.target), s102_5d: D.s102_5d != null ? Math.round(D.s102_5d) : "—",
      v: D.s102 != null ? Math.round(D.s102 * 100) : "—",
      tp: fmt(D.tp), dtp: D.tpChg20 != null ? Math.round(D.tpChg20 * 100) : "—",
      bb: fmt(D.bb), dbb: D.bbChg20 != null ? Math.round(D.bbChg20 * 100) : "—",
      hy: fmt(D.hy), dhy: D.hyChg20 != null ? Math.round(D.hyChg20 * 100) : "—",
      bbb: D.bbBbb != null ? Math.round(D.bbBbb * 100) : "—",
      dbbb: D.bbBbbChg20 != null ? Math.round(D.bbBbbChg20 * 100) : "—",
      bubb: D.bBb != null ? Math.round(D.bBb * 100) : "—",
      dbubb: D.bBbChg20 != null ? Math.round(D.bBbChg20 * 100) : "—",
      ccc: fmt(D.ccc), move: fmt(D.move, 1), vix: fmt(D.vix, 1),
      si: D.sofrIorb != null ? Math.round(D.sofrIorb * 100) : "—", sid: D.sofrIorbDays,
      d2: D.dt2 != null ? Math.round(D.dt2 * 100) : "—",
      ds: D.s3010 != null ? Math.round(D.s3010 * 100) : "—",
      ds20: D.d_s3010 != null ? Math.round(D.d_s3010) : "—",
      d102: D.d_s102 != null ? Math.round(D.d_s102) : "—",
      dt: D.dtTarget != null ? Math.round(D.dtTarget * 100) : "—",
      d30: D.dt30 != null ? Math.round(D.dt30 * 100) : "—",
    }[k] ?? "—"));
    return `<span><i class="dot ${st.hits[i] ? "y" : ""}"></i>${c[0]}　${txt}</span>`;
  }).join("");

  let badge = "";
  if (isCurrent) badge = `<span class="badge on">进行中</span>`;
  else if (st.triggered) badge = `<span class="badge warn">条件满足</span>`;
  else badge = `<span class="badge">未触发</span>`;
  if (st.need3of5 && !st.triggered) {
    const n = st.hits.filter(Boolean).length;
    if (n > 0) badge = `<span class="badge warn">部分触发 ${n}/5</span>`;
  }

  return `<div class="stage ${isCurrent ? "active" : ""}">
    <div class="sh"><span class="st">${st.name}</span>${badge}</div>
    <p>${st.desc}</p>
    <div class="cond">${condHtml}</div>
    <div class="falsey"><b>证伪：</b>${st.falsify}</div>
  </div>`;
}

function renderStages() {
  const js = judgeStages();
  const cur = js.findIndex((s) => s.triggered && !js.slice(0, js.indexOf(s)).some((p) => p.triggered));
  const activeIdx = js.findIndex((s) => s.triggered);
  const curStage = activeIdx >= 0 ? js[activeIdx] : null;
  const next = js.find((s, i) => i > activeIdx && !s.triggered) || js[activeIdx + 1];

  // 顶部当前阶段
  if (curStage) {
    $("#stageTitle").textContent = curStage.name + "  ·  确认";
    let n = "";
    if (next) {
      if (next.key === "s2") {
        const gap = D.d_s3010 != null ? Math.max(0, Math.round(15 - D.d_s3010)) : null;
        n = `下一步触发：${next.name}：20日内 30Y-10Y 扩大 ≥15bp 且 30Y 上行 ≥10bp、期限溢价不回落。` +
            `当前 30Y-10Y ${D.s3010 != null ? Math.round(D.s3010 * 100) : "—"}bp、` +
            `20日变化 ${D.d_s3010 != null ? Math.round(D.d_s3010) : "—"}bp，` +
            `距“扩大≥15bp”还差 ${gap != null ? gap : "—"}bp。`;
      } else {
        n = `下一步触发：${next.name} —— ${next.conds.map((c) => c[0]).join("、")}。`;
      }
    }
    $("#stageNext").innerHTML = n || "阈值判定见下方五阶段路径。";
  } else {
    $("#stageTitle").textContent = "未进入任何阶段";
    $("#stageNext").textContent = "当前无阶段条件被确认，按阈值逐项跟踪。";
  }
  $("#stages").innerHTML = js.map((s, i) => renderStage(s, activeIdx, i === activeIdx, js[i + 1])).join("");
}

function renderLadder() {
  $("#ladder").innerHTML = LADDER.map((r) => {
    const v = val(r.oas), chg = val(r.chg);
    const sv = val(r.stepVal);
    const sc = val(r.stepChg);
    const state = (chg != null && chg > 0) || (sc != null && sc > 0) ? "进行中" : "未走阔";
    return `<div class="rung">
      <div class="rh"><span class="rt">${r.title}</span>
        <span class="badge ${(chg != null && chg > 0) ? "warn" : "on"}">${state}</span></div>
      <div class="big">${v != null ? fmt(v * 100, 0) : "—"}<small style="font-size:13px;color:var(--tx2)">bp</small></div>
      <div class="meta">利差20日变化 <span class="${clsOf(chg)}">${signed(chg != null ? chg * 100 : null)}bp</span></div>
      <div class="meta">${r.step} ${sv != null ? fmt(sv * 100, 0) + "bp" : "—"}（20日 <span class="${clsOf(sc)}">${signed(sc != null ? sc * 100 : null)}bp</span>）</div>
    </div>`;
  }).join("");
}

function renderTables() {
  const asof = D._dates[D._dates.length - 1] || "—";
  const mk = (title, hint, rows) => {
    const body = rows.map(([name, id, u]) => {
      if (id === "SOFR_IORB") {
        const a = DATA.series["SOFR"], b = DATA.series["IORB"];
        const cur = D.sofrIorb;
        const d5 = (a && b && a.prev5 && b.prev5) ? cur - (a.prev5[1] - b.prev5[1]) : null;
        const d20 = (a && b && a.prev20 && b.prev20) ? cur - (a.prev20[1] - b.prev20[1]) : null;
        return `<tr><td>${name}<br><span style="color:var(--tx3);font-family:var(--mono);font-size:11px">${id}</span></td>
          <td class="num">${fmt(cur, 2)} ${u}</td><td class="num" style="font-family:inherit">${asof}</td>
          <td class="num ${clsOf(d5)}">${d5 == null ? "—" : signed(d5 * 100) + "bp"}</td>
          <td class="num ${clsOf(d20)}">${d20 == null ? "—" : signed(d20 * 100) + "bp"}</td>
          <td>自算</td></tr>`;
      }
      const s = DATA.series[id];
      if (!s) return `<tr><td>${name}</td><td class="num" colspan="4">暂无数据</td></tr>`;
      const l = s.latest ? s.latest[1] : null;
      const d = s.latest ? s.latest[0] : "—";
      const f5 = s.latest && s.prev5 ? (l - s.prev5[1]) : null;
      const f20 = s.latest && s.prev20 ? (l - s.prev20[1]) : null;
      const isPct = u === "%";
      const d5 = f5 == null ? "—" : (isPct ? signed(f5 * 100) + "bp" : signed(f5, 2));
      const d20 = f20 == null ? "—" : (isPct ? signed(f20 * 100) + "bp" : signed(f20, 2));
      return `<tr><td>${name}<br><span style="color:var(--tx3);font-family:var(--mono);font-size:11px">${id}</span></td>
        <td class="num">${fmt(l, 2)} ${u}</td><td class="num" style="font-family:inherit">${d}</td>
        <td class="num ${clsOf(f5)}">${d5}</td><td class="num ${clsOf(f20)}">${d20}</td>
        <td>${s.source}</td></tr>`;
    }).join("");
    return `<section class="card"><h2>${title}</h2>${hint ? `<div class="hint">${hint}</div>` : ""}
      <div class="tw"><table><thead><tr><th>指标</th><th class="num">最新</th><th class="num">日期</th>
      <th class="num">5期变化</th><th class="num">20期变化</th><th>来源</th></tr></thead><tbody>${body}</tbody></table></div></section>`;
  };

  const T = [];
  T.push(mk("政策与 OIS 代理", "", [
    ["联邦基金目标上限", "DFEDTARU", "%"], ["EFFR 有效联邦基金利率", "EFFR", "%"],
    ["SOFR", "SOFR", "%"], ["IORB 准备金利率", "IORB", "%"],
    ["SOFR-IORB", "SOFR_IORB", "%"],
  ]));

  T.push(mk("收益率曲线", "", [
    ["3个月美债", "DGS3MO", "%"], ["1年期美债", "DGS1", "%"], ["2年期美债", "DGS2", "%"],
    ["5年期美债", "DGS5", "%"], ["10年期美债", "DGS10", "%"], ["30年期美债", "DGS30", "%"],
    ["10Y-2Y 利差", "T10Y2Y", "%"], ["30Y-10Y 利差", "S30Y10Y", "%"],
  ]));
  T.push(mk("期限溢价与供给承接", "", [
    ["10Y 期限溢价 (Kim-Wright)", "THREEFYTP10", "%"],
    ["ON RRP 余额", "RRPONTSYD", "十亿美元"], ["美联储总资产", "WALCL", "十亿美元"],
    ["银行准备金", "WRESBAL", "十亿美元"], ["TGA 财政部账户", "WTREGEN", "十亿美元"],
  ]));
  T.push(mk("信用传导（ICE BofA OAS）",
    "阶梯差由 OAS 逐日相减自算：BB-BBB 看压力是否跨投机级门槛（堕落天使边界），B-BB 看高收益内部质量迁移，CCC-B 看尾部压力，HY-IG 看投机级与投资级的整体分化。", [
    ["IG 投资级 OAS", "BAMLC0A0CM", "%"], ["BBB 级 OAS", "BAMLC0A4CBBB", "%"],
    ["BB 级 OAS", "BAMLH0A1HYBB", "%"], ["B 级 OAS", "BAMLH0A2HYB", "%"],
    ["CCC 及以下 OAS", "BAMLH0A3HYC", "%"], ["HY 高收益 OAS", "BAMLH0A0HYM2", "%"],
  ]));

  const head = `<tr><th>指标</th><th class="num">最新</th><th class="num">日期</th>
    <th class="num">5期变化</th><th class="num">20期变化</th><th>来源</th></tr>`;
  const wrap = (title, hint, body) =>
    `<section class="card"><h2>${title}</h2>${hint ? `<div class="hint">${hint}</div>` : ""}
     <div class="tw"><table><thead>${head}</thead><tbody>${body}</tbody></table></div></section>`;

  // 阶梯差表（自算）：阶梯差的 5/20 期变化由两条 OAS 序列各自的变化相减得到
  const stepRows = [
    ["BB-BBB 阶梯差（投机级门槛）", "BB_BBB", "bbBbb", "bbBbbChg20", "BAMLH0A1HYBB", "BAMLC0A4CBBB"],
    ["B-BB 阶梯差（高收益内部迁移）", "B_BB", "bBb", "bBbChg20", "BAMLH0A2HYB", "BAMLH0A1HYBB"],
    ["CCC-B 阶梯差（尾部压力）", "CCC_B", "cccB", "cccBChg20", "BAMLH0A3HYC", "BAMLH0A2HYB"],
    ["CCC-BB 利差差", "CCC_BB", "cccBb", "cccBbChg20", "BAMLH0A3HYC", "BAMLH0A1HYBB"],
    ["HY-IG 利差差", "HY_IG", "hyIg", "hyIgChg20", "BAMLH0A0HYM2", "BAMLC0A0CM"],
  ];
  const delta = (a, b, n) => {
    const sa = DATA.series[a], sb = DATA.series[b];
    if (!sa || !sb) return null;
    const ref = n === 5 ? (sa.prev5 && sb.prev5) : (sa.prev20 && sb.prev20);
    if (!ref) return null;
    const rb = n === 5 ? sb.prev5[1] : sb.prev20[1];
    const ra = n === 5 ? sa.prev5[1] : sa.prev20[1];
    return (sa.latest[1] - sb.latest[1]) - (ra - rb);
  };
  const stepBody = stepRows.map(([name, code, vk, ck, a, b]) => {
    const v = val(vk), d5 = delta(a, b, 5), d20 = delta(a, b, 20);
    return `<tr><td>${name}<br><span style="color:var(--tx3);font-family:var(--mono);font-size:11px">${code}</span></td>
      <td class="num">${fmt(v != null ? v * 100 : null, 0)} bp</td><td class="num" style="font-family:inherit">${asof}</td>
      <td class="num ${clsOf(d5)}">${d5 == null ? "—" : signed(d5 * 100) + "bp"}</td>
      <td class="num ${clsOf(d20)}">${d20 == null ? "—" : signed(d20 * 100) + "bp"}</td><td>OAS 自算</td></tr>`;
  }).join("");

  T.push(wrap("阶梯差（OAS 逐日相减自算）",
    "压力是否跨投机级门槛、高收益内部质量迁移、尾部压力、投机级与投资级整体分化。",
    stepBody));
  T.push(mk("流动性 / 踩踏",
    "MOVE 是国债收益率的隐含波动（债市 VIX），定位是休克/踩踏确认指标，不是信用传导指标。阈值参考：<80 平静 / 80–120 正常偏高 / >120 压力 / >160 危机。", [
    ["MOVE 债市波动率", "MOVE", "指数"], ["VIX", "VIXCLS", "指数"],
    ["美元名义广义指数", "DTWEXBGS", "指数"], ["芝加哥联储金融条件指数", "NFCI", "指数"],
  ]));

  $("#tables").innerHTML = T.join("");
}

/* ---------- 图表 ---------- */
Chart.defaults.color = "#8b98ab";
Chart.defaults.borderColor = "rgba(255,255,255,.06)";
Chart.defaults.font.family = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif";
Chart.defaults.font.size = 11;

const charts = {};
function mkLine(canvasId, datasets, opts = {}) {
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === "undefined") return;
  if (charts[canvasId]) charts[canvasId].destroy();
  charts[canvasId] = new Chart(el, {
    type: "line",
    data: { labels: opts.labels || [], datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, padding: 12, usePointStyle: true } },
        tooltip: {
          backgroundColor: "#0d141d", borderColor: "#273244", borderWidth: 1,
          titleColor: "#e8eef6", bodyColor: "#aab6c6", padding: 10,
          callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y, opts.decimals ?? 2)}${opts.unit || ""}` },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: opts.maxTicks ?? 8, maxRotation: 0 } },
        y: { grid: { color: "rgba(255,255,255,.05)" }, ticks: { callback: (v) => v + (opts.tickSuffix ?? "") } },
      },
      elements: { point: { radius: 0, hitRadius: 8, hoverRadius: 3 }, line: { borderWidth: 1.8, tension: 0.25 } },
      ...(opts.extra || {}),
    },
  });
}

function renderCharts() {
  const c = D._curve, dates = D._dates;
  const latest = dates[dates.length - 1];
  const pick = (n) => (dates.length > n ? dates[dates.length - 1 - n] : dates[0]);
  const labels = ["3M", "1Y", "2Y", "5Y", "10Y", "30Y"];
  const cols = ["3 Mo", "1 Yr", "2 Yr", "5 Yr", "10 Yr", "30 Yr"];
  const mkDS = (d, color, name) => ({
    label: name, borderColor: color, backgroundColor: color,
    data: cols.map((k) => (c[d] && c[d][k] != null ? c[d][k] : null)), spanGaps: true,
  });
  mkLine("cCurve", [mkDS(latest, "#2dd4bf", "当前"), mkDS(pick(21), "#60a5fa", "1月前"), mkDS(pick(63), "#a78bfa", "3月前")],
    { labels, decimals: 2, unit: "%" });

  const slice = (arr, n) => arr.slice(-n);
  const slabels = (arr, n) => slice(arr, n).map((x) => x[0].slice(5));
  mkLine("cSpread", [
    { label: "10Y-2Y", borderColor: "#2dd4bf", backgroundColor: "#2dd4bf", data: slice(D._s102, 250).map((x) => x[1] * 100) },
    { label: "30Y-10Y", borderColor: "#fb923c", backgroundColor: "#fb923c", data: slice(D._s3010, 250).map((x) => x[1] * 100) },
  ], { labels: slabels(D._s102, 250), decimals: 0, unit: "bp", tickSuffix: "bp" });

  const oasIds = [["BAMLH0A3HYC", "CCC", "#f87171"], ["BAMLH0A2HYB", "B", "#fb923c"],
                 ["BAMLH0A1HYBB", "BB", "#fbbf24"], ["BAMLC0A4CBBB", "BBB", "#a78bfa"],
                 ["BAMLH0A0HYM2", "HY", "#34d399"]];
  // 并集日期，防止某条序列缺日导致整段留白
  const oasDates = [...new Set(oasIds.map(([id]) => DATA.series[id]?.rows || [])
    .flat().map((x) => x[0]))].sort();
  const oasWindow = oasDates.slice(-250);
  const oasLabels = oasWindow.map((d) => d.slice(5));
  mkLine("cOas", oasIds.map(([id, nm, col]) => {
    const s = DATA.series[id];
    if (!s) return { label: nm, data: oasWindow.map(() => null), borderColor: col };
    const m = new Map(s.rows.map((x) => [x[0], x[1]]));
    return { label: nm, borderColor: col, backgroundColor: col, data: oasWindow.map((d) => m.get(d) ?? null) };
  }), { labels: oasLabels, decimals: 2, unit: "%" });

  const ladSrc = (a, b) => {
    const A = DATA.series[a]?.rows || [], B = DATA.series[b]?.rows || [];
    const mb = new Map(B.map((x) => [x[0], x[1]]));
    return A.slice(-250)
      .filter((x) => mb.has(x[0]))
      .map((x) => [x[0], (x[1] - mb.get(x[0])) * 100]);
  };
  const ladSets = [ladSrc("BAMLH0A1HYBB", "BAMLC0A4CBBB"), ladSrc("BAMLH0A2HYB", "BAMLH0A1HYBB"), ladSrc("BAMLH0A0HYM2", "BAMLC0A0CM")];
  // 用并集日期，避免某条缺失导致整段留白
  const ladDates = [...new Set(ladSets.flat().map((x) => x[0]))].sort();
  const ladLabels = ladDates.map((d) => d.slice(5));
  mkLine("cLadder", [["BB-BBB", "#fbbf24", 0], ["B-BB", "#fb923c", 1], ["HY-IG", "#34d399", 2]].map(([nm, col, i]) => {
    const m = new Map(ladSets[i]);
    return { label: nm, borderColor: col, backgroundColor: col, data: ladDates.map((d) => m.get(d) ?? null) };
  }), { labels: ladLabels, decimals: 0, unit: "bp", tickSuffix: "bp" });

  const tailSets = [ladSrc("BAMLH0A3HYC", "BAMLH0A2HYB"), ladSrc("BAMLH0A3HYC", "BAMLH0A1HYBB")];
  const tailDates = [...new Set(tailSets.flat().map((x) => x[0]))].sort();
  const tailLabels = tailDates.map((d) => d.slice(5));
  mkLine("cTail", [["CCC-B", "#f87171", 0], ["CCC-BB", "#fb923c", 1]].map(([nm, col, i]) => {
    const m = new Map(tailSets[i]);
    return { label: nm, borderColor: col, backgroundColor: col, data: tailDates.map((d) => m.get(d) ?? null) };
  }), { labels: tailLabels, decimals: 0, unit: "bp", tickSuffix: "bp" });

  const mv = DATA.series["MOVE"]?.rows.slice(-250) || [];
  const vx = (DATA.series["VIXCLS"]?.rows || []).slice(-250);
  const mvMap = new Map(mv.map((x) => [x[0], x[1]]));
  const vxMap = new Map(vx.map((x) => [x[0], x[1]]));
  const volDates = [...new Set([...mv.map((x) => x[0]), ...vx.map((x) => x[0])])].sort().slice(-250);
  mkLine("cVol", [
    { label: "MOVE 债市VIX", borderColor: "#2dd4bf", backgroundColor: "#2dd4bf", data: volDates.map((d) => mvMap.get(d) ?? null) },
    { label: "VIX", borderColor: "#a78bfa", backgroundColor: "#a78bfa", data: volDates.map((d) => vxMap.get(d) ?? null) },
  ], { labels: volDates.map((d) => d.slice(5)), decimals: 1, unit: "" });
}

/* ---------- 主流程 ---------- */
let DATA = null;

async function load() {
  try {
    const r = await fetch("data/data.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    DATA = await r.json();
  } catch (e) {
    $("#failedBox").innerHTML = `<div class="failed"><b>数据加载失败：</b>${e.message}。请先在项目目录运行 <code>python scripts/fetch.py</code> 生成 data/data.json。</div>`;
    return false;
  }

  $("#asof").textContent = DATA.curve_latest || "—";
  $("#fetched").textContent = (DATA.generated_at || "").replace("T", " ").slice(0, 19) + " 本地";
  $("#logic").innerHTML = LOGIC;
  $("#footnote").innerHTML = FOOTNOTE;

  const f = (DATA.failed || []);
  const st = (DATA.stale || []);
  if (f.length || st.length) {
    let html = "";
    if (f.length) {
      html += `<div class="failed"><b>部分序列抓取失败（不影响其余指标）：</b><br>` +
        f.map((x) => `${x.id} ${x.name || ""}：${String(x.error).slice(0, 120)}`).join("<br>") + `</div>`;
    }
    if (st.length) {
      html += `<div class="failed"><b>以下序列本次更新失败，已回退到上次缓存（数据滞后，非最新）：</b><br>` +
        st.map((x) => `${x.id} ${x.name || ""}：${String(x.error).slice(0, 120)}`).join("<br>") + `</div>`;
    }
    $("#failedBox").innerHTML = html;
  } else {
    $("#failedBox").innerHTML = "";
  }

  buildDerived();
  renderKpis();
  renderStages();
  renderLadder();
  renderTables();
  renderCharts();
  return true;
}

$("#refresh").addEventListener("click", () => location.reload());
load();
