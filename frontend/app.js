// Anilop — экран мастера смены
const $ = (id) => document.getElementById(id);
const nf = (x, d = 1) => Number(x).toLocaleString("ru-RU", { maximumFractionDigits: d });
const pct = (x) => nf(x * 100, 2) + " %";
const hm = (iso) => iso.slice(11, 16);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const catCls = (c) => (c || "").replace(/ /g, "-");
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const dayText = (iso) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`;

let CFG = { categories: [] };
let SHIFTS = [];
let R = null;          // текущий отчёт
let CUR_STOP = null;   // открытая остановка
let PICK = null;       // выбранная мастером категория

async function api(url, opt = {}) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...opt });
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return r.json();
}

function toast(t) {
  const el = $("toast"); el.textContent = t; el.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}

async function refreshCfg() {
  CFG = await api("/api/config");
  const prov = { anthropic: "Claude", openai: "OpenAI" }[CFG.provider];
  let t = CFG.llm_enabled ? `ИИ: ${prov}, ${CFG.model}` : "ИИ: локальная модель, без интернета";
  if (CFG.feedback) t += `. Учтено решений мастера: ${CFG.feedback}`;
  $("engine").textContent = t;
  $("engine").classList.toggle("on", CFG.llm_enabled);
}

async function init() {
  await refreshCfg();
  await loadShifts();
  const fromHash = decodeURIComponent(location.hash.slice(1));
  const first = SHIFTS.find((s) => s.key === fromHash) || SHIFTS.find((s) => s.shift_id === "S01") || SHIFTS[0];
  if (first) { $("shiftSel").value = first.key; await openShift(first.key); }
  else $("title").textContent = "Нет данных. Загрузите выгрузку смены";
}

async function loadShifts() {
  SHIFTS = await api("/api/shifts");
  $("shiftSel").innerHTML = SHIFTS.map((s) =>
    `<option value="${esc(s.key)}">${esc(s.shift_id)}, ${esc(s.machine_id)}, ${dayText(s.date)}</option>`).join("");
  $("allBody").innerHTML = SHIFTS.map((s) => `
    <tr data-key="${esc(s.key)}" tabindex="0">
      <td><b>${esc(s.shift_id)}</b>${s.warnings ? '<span class="flag" title="Есть замечания к данным">неполные данные</span>' : ""}</td>
      <td>${esc(s.machine_id)}</td><td>${esc(s.product)}</td><td>${dayText(s.date)}</td>
      <td class="n"><span class="bar-mini"><i style="width:${s.oee * 100}%"></i></span><b>${pct(s.oee)}</b></td><td class="n">${pct(s.availability)}</td><td class="n">${pct(s.performance)}</td><td class="n">${pct(s.quality)}</td>
      <td class="n">${nf(s.good)} / ${nf(s.target_good)}</td><td class="n">${nf(s.stop_min)}</td>
    </tr>`).join("");
  document.querySelectorAll("#allBody tr").forEach((tr) => {
    const go = () => { $("shiftSel").value = tr.dataset.key; openShift(tr.dataset.key); window.scrollTo({ top: 0, behavior: "smooth" }); };
    tr.onclick = go; tr.onkeydown = (e) => { if (e.key === "Enter") go(); };
  });
}

async function openShift(key) {
  const [m, s] = key.split("/");
  R = await api(`/api/shifts/${encodeURIComponent(m)}/${encodeURIComponent(s)}`);
  history.replaceState(null, "", "#" + key);
  $("askOut").innerHTML = "";
  render();
  loadSummary();
}

// плавный счёт чисел при открытии смены
function countUp(el, to, fmt) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = fmt(to); return; }
  const from = el._v ?? 0, t0 = performance.now(), dur = 900;
  el._v = to;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// три кольца: доступность, производительность, качество
function renderRings() {
  const svg = $("rings");
  const rings = [["a", 110, R.availability], ["p", 89, R.performance], ["q", 68, R.quality]];
  if (!svg.childElementCount) {
    svg.innerHTML = `<defs>
      <linearGradient id="g-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF9AAA"/><stop offset="1" stop-color="#E5506A"/></linearGradient>
      <linearGradient id="g-p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FDE68A"/><stop offset="1" stop-color="#F59E0B"/></linearGradient>
      <linearGradient id="g-q" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#DDD6FE"/><stop offset="1" stop-color="#8B5CF6"/></linearGradient>
      <filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>` + rings.map(([k, r]) => {
      const c = 2 * Math.PI * r;
      return `<circle class="track" cx="120" cy="120" r="${r}" stroke-width="15"/>
        <circle class="arc" id="arc-${k}" cx="120" cy="120" r="${r}" stroke-width="15" stroke="url(#g-${k})" filter="url(#glow)"
          stroke-dasharray="${c}" stroke-dashoffset="${c}"/>`;
    }).join("");
  }
  requestAnimationFrame(() => rings.forEach(([k, r, v]) => {
    const c = 2 * Math.PI * r;
    $("arc-" + k).style.strokeDashoffset = c * (1 - Math.max(0, Math.min(1, v)));
  }));
}

// потери в штуках от теоретического максимума
function losses() {
  const perItem = R.produced ? R.ideal_min / R.produced : 0;
  if (!perItem) return { stops: 0, speed: 0, nodata: 0 };
  return {
    stops: Math.max(0, Math.round((R.planned_min - R.no_signal_min - R.run_min) / perItem)),
    speed: Math.max(0, Math.round((R.run_min - R.ideal_min) / perItem)),
    nodata: Math.round(R.no_signal_min / perItem),
  };
}

function renderTape() {
  const L = losses();
  const parts = [
    ["good", "годные", R.good],
    ["scrap", "брак", R.rejected],
    ["speed", "медленные циклы", L.speed],
    ["stops", "остановки", L.stops],
    ["nodata", "нет связи со станком", L.nodata],
  ].filter((p) => p[2] > 0);
  const total = Math.max(R.theoretical_max, parts.reduce((a, p) => a + p[2], 0));
  $("tape").innerHTML = parts.map(([c, , v]) => {
    const w = v / total * 100;
    return `<div class="t ${c}" style="width:${w}%">${w > 7 ? `<span>${nf(v)}</span>` : ""}</div>`;
  }).join("");
  $("tapeKey").innerHTML = parts.map(([c, name, v]) =>
    `<li><i class="t ${c}" style="background:var(--${{ good: "good", scrap: "q", speed: "p", stops: "a", nodata: "faint" }[c]})"></i>${name}<b>${nf(v)}</b></li>`).join("") +
    `<li>максимум за смену<b>${nf(R.theoretical_max)}</b></li>`;
  const planX = Math.min(100, R.target_good / total * 100);
  const goodX = R.good / total * 100;
  $("planMark").style.left = planX + "%";
  $("planLabel").textContent = `план ${nf(R.target_good)}`;
  const gap = $("gapMark");
  if (R.shortfall > 0) {
    gap.style.display = "";
    gap.style.left = goodX + "%"; gap.style.width = (planX - goodX) + "%";
    gap.title = `Не хватило до плана: ${nf(R.shortfall)} шт`;
  } else gap.style.display = "none";
}

function render() {
  $("title").textContent = `Смена ${R.shift_id} на ${R.machine_id}`;
  $("subtitle").textContent = `${R.product}, ${dayText(R.start)}, ${hm(R.start)}–${hm(R.end)}. Плановое время ${nf(R.planned_min)} мин, перерыв не входит.`;
  $("warnings").innerHTML = R.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("");

  countUp($("kGood"), R.good, (v) => nf(Math.round(v)));
  $("kPlan").textContent = nf(R.target_good);
  $("kShort").textContent = R.shortfall > 0 ? `не хватило ${nf(R.shortfall)} шт` : "план выполнен";
  $("kShort").classList.toggle("ok", R.shortfall <= 0);
  countUp($("kOee"), R.oee * 100, (v) => nf(v, 1) + "%");
  renderRings();
  renderTape();

  $("kA").textContent = pct(R.availability);
  $("kAd").textContent = `станок работал ${nf(R.run_min)} из ${nf(R.planned_min - R.no_signal_min)} мин`;
  $("kP").textContent = pct(R.performance);
  $("kPd").textContent = `${nf(R.produced)} шт за это время, медленных циклов ${R.slow_cycles}`;
  $("kQ").textContent = pct(R.quality);
  $("kQd").textContent = `${nf(R.good)} годных из ${nf(R.produced)}, брак ${nf(R.rejected)}`;

  // хронология
  const byId = Object.fromEntries(R.stops.map((s) => [s.record_id, s]));
  $("timeline").innerHTML = R.timeline.map((t) => {
    const st = byId[t.record_id];
    const label = t.state === "STOP" && st ? (t.width > 5.5 ? `${Math.round(st.minutes)} мин` : t.width > 2 ? `${Math.round(st.minutes)}` : "") : "";
    const tip = `${hm(t.start)}–${hm(t.end)}${st ? ", " + st.final_category : ""}`;
    return `<div class="seg ${t.state}${t.record_id === CUR_STOP ? " on" : ""}" data-id="${esc(t.record_id)}" style="left:${t.left}%;width:${t.width}%" title="${esc(tip)}"><span>${label}</span></div>`;
  }).join("");
  document.querySelectorAll(".seg.STOP").forEach((el) => el.onclick = () => openStop(el.dataset.id));
  const s0 = new Date(R.start), s1 = new Date(R.end), span = s1 - s0;
  let ticks = "";
  for (let t = new Date(s0); t <= s1; t = new Date(t.getTime() + 2 * 3600e3)) {
    ticks += `<span style="left:${(t - s0) / span * 100}%">${String(t.getHours()).padStart(2, "0")}:00</span>`;
  }
  $("ticks").innerHTML = ticks;

  // список остановок
  $("stopsBody").innerHTML = R.stops.length ? R.stops.map((s) => {
    const review = !s.decision && s.model.needs_review;
    const state = s.decision ? `<small class="ok">подтвердил мастер</small>`
      : review ? `<small class="rv">нужно ваше решение</small>`
      : `<small>ИИ уверен на ${Math.round(s.model.confidence * 100)} %</small>`;
    return `<li class="stop${review ? " review" : ""}" data-id="${esc(s.record_id)}" tabindex="0">
      <div class="when"><b>${hm(s.start)}</b><span>${nf(s.minutes)} мин</span></div>
      <div class="what"><p><em>станок</em>${esc(s.message?.text || "сообщения нет")}</p><p><em>мастер</em>${esc(s.note?.comment || "заметки нет")}</p></div>
      <div class="why"><span class="cat ${catCls(s.final_category)}">${esc(s.final_category)}</span>${state}</div>
    </li>`;
  }).join("") : `<li class="stop-empty">Остановок в эту смену не было.</li>`;
  document.querySelectorAll(".stop[data-id]").forEach((li) => {
    li.onclick = () => openStop(li.dataset.id);
    li.onkeydown = (e) => { if (e.key === "Enter") openStop(li.dataset.id); };
  });

  // минуты по причинам
  const mbr = R.minutes_by_reason;
  $("totalStop").textContent = `всего ${nf(Object.values(mbr).reduce((a, b) => a + b, 0))} мин`;
  $("reasons").innerHTML = Object.entries(mbr).filter(([k, v]) => v > 0 || CFG.categories.includes(k)).map(([k, v]) =>
    `<div class="reason ${catCls(k)}${v ? "" : " zero"}"><b>${nf(v)}</b><span>${esc(k)}, мин</span></div>`).join("");

  document.querySelectorAll("#allBody tr").forEach((tr) => tr.classList.toggle("cur", tr.dataset.key === R.key));
  if (CUR_STOP) fillDrawer(R.stops.find((s) => s.record_id === CUR_STOP));
}

async function loadSummary() {
  const key = R.key;
  $("summary").innerHTML = '<p class="muted">Разбираю смену…</p>';
  const [m, s] = key.split("/");
  try {
    const S = await api(`/api/shifts/${encodeURIComponent(m)}/${encodeURIComponent(s)}/summary`);
    if (R.key !== key) return;
    const list = (a) => a && a.length ? "<ul>" + a.map((x) => `<li>${esc(x)}</li>`).join("") + "</ul>" : '<p class="muted">Нечего уточнять.</p>';
    $("sumEngine").textContent = S.engine === "правила"
      ? "Собрано по правилам. С ключом языковой модели текст пишет ИИ."
      : `Написал ${S.engine}`;
    $("summary").innerHTML = `<p class="headline">${esc(S.headline)}</p>
      <h3>Что съело выпуск</h3>${list(S.bullets)}
      <h3>Что сделать на следующей смене</h3>${list(S.actions)}
      <h3>Что уточнить</h3>${list(S.questions)}`;
  } catch (e) { $("summary").innerHTML = `<p class="muted">Сводка не загрузилась: ${esc(e.message)}</p>`; }
}

$("askForm").onsubmit = async (e) => {
  e.preventDefault();
  const q = $("askInput").value.trim();
  if (!q) return $("askInput").focus();
  const [m, s] = R.key.split("/");
  $("askOut").innerHTML = `<div class="answer"><span class="q">${esc(q)}</span>Думаю…</div>`;
  try {
    const a = await api(`/api/shifts/${encodeURIComponent(m)}/${encodeURIComponent(s)}/ask`, { method: "POST", body: JSON.stringify({ question: q }) });
    $("askOut").innerHTML = `<div class="answer"><span class="q">${esc(q)}</span>${esc(a.answer)}</div>`;
  } catch (err) { $("askOut").innerHTML = `<div class="answer">Не получилось: ${esc(err.message)}</div>`; }
};

function openStop(id) {
  const s = R.stops.find((x) => x.record_id === id);
  if (!s) return;
  CUR_STOP = id;
  PICK = s.final_category;
  $("dMaster").value = localStorage.getItem("anilop.master") || "";
  $("dComment").value = s.decision?.comment || "";
  render();
  $("drawer").classList.add("open");
  $("dCats").querySelector("button")?.focus({ preventScroll: true });
}

async function fillDrawer(s) {
  if (!s) return;
  $("dTitle").textContent = `Остановка в ${hm(s.start)}`;
  $("dTime").textContent = `${hm(s.start)}–${hm(s.end)}, ${nf(s.minutes)} мин`;
  $("dMsg").textContent = s.message?.text || "В этом интервале станок ничего не записал";
  $("dMsgMeta").textContent = s.message ? `в ${hm(s.message.time)}, запись ${s.message.record_id}` : "";
  $("dNote").textContent = s.note?.comment || "Заметки нет";
  $("dNoteMeta").textContent = s.note ? `${hm(s.note.start)}–${hm(s.note.end)}, запись ${s.note.record_id}` : "";
  const m = s.model;
  const name = (v) => v.label === "нет_информации" ? "причину не называет" : v.label;
  const src = Object.entries(m.by_source || {}).map(([k, v]) => `${k === "message" ? "по записи станка" : "по записи мастера"}: ${esc(name(v))}`).join("; ");
  $("dAi").className = "verdict" + (m.conflict ? " conflict" : "");
  $("dAi").innerHTML = `
    <div class="v-head"><b>${m.conflict ? "Записи расходятся. ИИ предлагает" : "ИИ считает, что это"} <span class="cat ${catCls(m.category)}">${esc(m.category)}</span></b>
      <span class="conf">уверенность ${Math.round(m.confidence * 100)} %</span></div>
    <p>${esc(m.explanation)}</p>
    ${m.question ? `<p class="question">${esc(m.question)}</p>` : ""}
    ${m.local && m.local.category !== m.category ? `<p class="src">Простая модель предлагала: ${esc(m.local.category)}</p>` : ""}
    ${src ? `<p class="src">${src}</p>` : ""}`;
  $("dCats").innerHTML = CFG.categories.map((c) =>
    `<button type="button" class="${c === PICK ? "sel" : ""}" data-c="${esc(c)}" aria-pressed="${c === PICK}">${esc(c)}</button>`).join("");
  document.querySelectorAll("#dCats button").forEach((b) => b.onclick = () => { PICK = b.dataset.c; fillDrawer(s); });
  $("dUndo").style.display = s.decision ? "" : "none";
  const [mid, sid] = R.key.split("/");
  const h = await api(`/api/shifts/${mid}/${sid}/stops/${s.record_id}/history`);
  $("dHist").innerHTML = h.length ? "<b>Кто менял причину</b><br>" + h.map((x) =>
    `${esc(x.decided_at.slice(0, 16).replace("T", " "))}, ${esc(x.master || "мастер")}: ${esc(x.model_category || "—")} → ${esc(x.category)}${x.comment ? ` (${esc(x.comment)})` : ""}`).join("<br>") : "";
}

$("dSave").onclick = async () => {
  const s = R.stops.find((x) => x.record_id === CUR_STOP);
  const [mid, sid] = R.key.split("/");
  localStorage.setItem("anilop.master", $("dMaster").value);
  const before = R.oee;
  R = await api(`/api/shifts/${mid}/${sid}/stops/${s.record_id}/decision`, {
    method: "POST", body: JSON.stringify({ category: PICK, master: $("dMaster").value || null, comment: $("dComment").value || null }),
  });
  render(); loadSummary(); refreshCfg();
  toast(`Причина сохранена: ${nf(s.minutes)} мин записаны как «${PICK}». OEE ${Math.abs(R.oee - before) < 1e-9 ? "не изменился" : "теперь " + pct(R.oee)}.`);
};

$("dUndo").onclick = async () => {
  const [mid, sid] = R.key.split("/");
  R = await api(`/api/shifts/${mid}/${sid}/stops/${CUR_STOP}/decision`, { method: "DELETE" });
  PICK = R.stops.find((x) => x.record_id === CUR_STOP)?.final_category;
  render(); loadSummary(); refreshCfg();
  toast("Вернули вариант ИИ");
};

function closeDrawer() { $("drawer").classList.remove("open"); CUR_STOP = null; if (R) render(); }
$("closeDrawer").onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && CUR_STOP) closeDrawer(); });
$("shiftSel").onchange = (e) => { CUR_STOP = null; $("drawer").classList.remove("open"); openShift(e.target.value); };
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async (e) => {
  const fd = new FormData();
  [...e.target.files].forEach((f) => fd.append("files", f));
  try {
    const r = await fetch("/api/import", { method: "POST", body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail);
    await loadShifts();
    toast(j.new_shifts.length ? `Выгрузка загружена, новых смен: ${j.new_shifts.length}` : "Выгрузка загружена, новых смен нет");
    if (j.new_shifts[0]) { $("shiftSel").value = j.new_shifts[0]; openShift(j.new_shifts[0]); }
  } catch (err) { toast("Не загрузилось: " + err.message); }
  e.target.value = "";
};

init().catch((e) => { document.querySelector(".page").innerHTML = `<div class="warn">Сервер не ответил: ${esc(e.message)}. Проверьте, что он запущен.</div>`; });
