
/* 交易警示 PWA
 * 只做提醒：不拉行情、不推荐个股。所有计算来自你输入的数据。
 */

let deferredPrompt = null;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const LS = {
  get(k, d=null){ try{ const v = localStorage.getItem(k); return v===null? d: JSON.parse(v);}catch{return d;} },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch{} }
};

function fmt2(x){
  if (!isFinite(x)) return "—";
  // 尽量保持 2 位小数，但整数不强制 .00
  const s = (Math.round(x*100)/100).toFixed(2);
  return s.replace(/\.00$/, "");
}

function parseNum(v){
  if (!v) return NaN;
  const n = Number(String(v).replace(/[^\d.\-]/g, ""));
  return isFinite(n) ? n : NaN;
}

/* ---------- 安装按钮 ---------- */
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btn = $("#btnInstall");
  if (btn) btn.hidden = false;
});

$("#btnInstall")?.addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  try { await deferredPrompt.userChoice; } catch {}
  deferredPrompt = null;
  $("#btnInstall").hidden = true;
});

/* ---------- Service Worker ---------- */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(()=>{});
  });
}

/* ---------- Wake Lock：保持常亮 ---------- */
let wakeLock = null;
async function toggleWakeLock(){
  if (!("wakeLock" in navigator)) {
    alert("你的浏览器不支持“保持常亮”。可把页面保持在前台使用。");
    return;
  }
  try{
    if (!wakeLock){
      wakeLock = await navigator.wakeLock.request("screen");
      $("#btnWake").textContent = "保持常亮：开";
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
        $("#btnWake").textContent = "保持常亮：关";
      });
    } else {
      await wakeLock.release();
      wakeLock = null;
      $("#btnWake").textContent = "保持常亮：关";
    }
  }catch(err){
    alert("无法开启常亮（可能需要手动允许，或必须在前台）。");
  }
}
$("#btnWake")?.addEventListener("click", toggleWakeLock);

document.addEventListener("visibilitychange", () => {
  // 页面切后台会自动释放；回到前台时不自动重开（避免误开）
  if (document.visibilityState !== "visible") return;
});

/* ---------- 仓位计算器 ---------- */
function updatePosition(){
  const cap = parseNum($("#inpCapital")?.value);
  const out = $("#posResult");
  if (!out) return;
  if (!isFinite(cap) || cap<=0){
    out.textContent = "输入资金后显示：单票上限 / 首次买入上限";
    return;
  }
  const maxOne = cap * 0.30;
  const first = cap * 0.15;
  out.innerHTML = `
    单只股票上限（30%）：<b>${fmt2(maxOne)}</b><br/>
    第一次买入上限（15%）：<b>${fmt2(first)}</b><br/>
    建议：分 2~3 次加仓，永远留子弹
  `;
  LS.set("capital", cap);
}
$("#inpCapital")?.addEventListener("input", updatePosition);

/* ---------- 止损/止盈计算器 ---------- */
function updateSL(){
  const buy = parseNum($("#inpBuy")?.value);
  const now = parseNum($("#inpNow")?.value);
  const sl = $("#slResult");
  const pnl = $("#pnlResult");
  if (!sl || !pnl) return;

  if (!isFinite(buy) || buy<=0){
    sl.textContent = "输入买入价后显示：-8% / -10% / +8% 对应价格";
    pnl.textContent = "将自动提示：是否触发 -8% / -10% / +8%";
    return;
  }
  const p8 = buy * 0.92;
  const p10 = buy * 0.90;
  const tp8 = buy * 1.08;

  sl.innerHTML = `
    -8% 处理价：<b>${fmt2(p8)}</b><br/>
    -10% 清仓价：<b>${fmt2(p10)}</b><br/>
    +8% 第一卖点：<b>${fmt2(tp8)}</b>
  `;

  if (!isFinite(now) || now<=0){
    pnl.textContent = "（可选）输入当前价，自动提示是否触发规则。";
    return;
  }

  const ret = (now / buy - 1) * 100;
  let msg = `当前浮动：<b>${fmt2(ret)}%</b>。`;
  let cls = "result";

  if (now <= p10){
    msg += ` <b style="color:var(--danger)">已触发 -10%：必须清仓。</b>`;
    cls = "result dangerish";
  } else if (now <= p8){
    msg += ` <b style="color:var(--danger)">已触发 -8%：必须处理。</b>`;
    cls = "result warnish";
  } else if (now >= tp8){
    msg += ` <b style="color:var(--good)">达到 +8%：卖出 1/3 锁利润。</b>`;
    cls = "result goodish";
  } else {
    msg += ` 未触发关键阈值。`;
  }
  pnl.innerHTML = msg;
}
$("#inpBuy")?.addEventListener("input", updateSL);
$("#inpNow")?.addEventListener("input", updateSL);

/* ---------- 下单前检查表 ---------- */
function readRadio(name){
  const el = document.querySelector(`input[name="${name}"]:checked`);
  return el ? el.value : null;
}

function setDecision(type, text){
  const box = $("#decision");
  if (!box) return;
  box.classList.remove("good","warn","danger");
  if (type) box.classList.add(type);
  box.querySelector(".decision-body").innerHTML = text;
}

function evaluateChecklist(){
  const q1 = readRadio("q1"); // in/out/no/u
  const q2 = readRadio("q2"); // y/n/u
  const q3 = readRadio("q3"); // y/n/u
  const q5 = readRadio("q5"); // y/n/u
  const q6 = readRadio("q6"); // n/y/u  (n=不慌)
  const risk = parseNum($("#inpRisk")?.value);

  // 统计不确定
  const arr = [q1,q2,q3,q5,q6];
  const uncertain = arr.filter(v => v===null || v==="u").length + (isFinite(risk)?0:1);

  // 硬性否决（任何一个命中 -> 不买）
  const hard =
    (q1==="no") || (q1==="out") ||
    (q2==="n") ||
    (q5==="n") ||
    (q6==="y") ||
    (!isFinite(risk) || risk<=0);

  $("#hardStop").hidden = !hard;

  // 保存
  LS.set("check", {q1,q2,q3,q5,q6,risk: isFinite(risk)? risk: null});

  // 生成结论
  if ([q1,q2,q3,q5,q6].every(v=>v!==null) && isFinite(risk) && risk>0){
    if (hard){
      setDecision("danger", `
        <b style="color:var(--danger)">不买。</b> 已触发硬性否决。<br/>
        现在要做的事：<b>关掉下单页面</b> → 回到“选股过滤/买点”重新找标的。
      `);
      return;
    }
    if (uncertain >= 2){
      setDecision("warn", `
        <b style="color:var(--warn)">暂不买。</b> 你有 <b>${uncertain}</b> 个“不确定”。<br/>
        规则：有 2 个“不确定”就不买。先补证据（资金/承接/行业/风险）。
      `);
      return;
    }
    // 正常通过：提醒仓位与止损
    setDecision("good", `
      <b style="color:var(--good)">可以考虑小仓试错。</b><br/>
      仍需遵守：首次 ≤ 15%，单票 ≤ 30%；止损写死：<b>-8% 处理 / -10% 清仓</b>。
    `);
  } else {
    setDecision(null, `先把选项填完。规则：有 2 个“不确定”就不买。`);
  }
}

$$('input[type="radio"]').forEach(el => el.addEventListener("change", evaluateChecklist));
$("#inpRisk")?.addEventListener("input", evaluateChecklist);

$("#btnReset")?.addEventListener("click", () => {
  $$('input[type="radio"]').forEach(el => el.checked = false);
  $("#inpRisk").value = "";
  LS.set("check", null);
  $("#hardStop").hidden = true;
  setDecision(null, "先把选项填完。规则：有 2 个“不确定”就不买。");
});

/* ---------- 冲动按钮：30 秒冷静 ---------- */
let timer = null;
function openPanic(){
  const modal = $("#panicModal");
  const cd = $("#countdown");
  if (!modal || !cd) return;
  modal.hidden = false;
  let t = 30;
  cd.textContent = String(t);
  clearInterval(timer);
  timer = setInterval(() => {
    t -= 1;
    cd.textContent = String(t);
    if (t <= 0){
      clearInterval(timer);
      timer = null;
      cd.textContent = "0";
    }
  }, 1000);
}
function closePanic(){
  const modal = $("#panicModal");
  if (!modal) return;
  modal.hidden = true;
  if (timer) clearInterval(timer);
  timer = null;
}
$("#btnPanic")?.addEventListener("click", openPanic);
$("#btnClosePanic")?.addEventListener("click", closePanic);
$("#panicModal")?.addEventListener("click", (e) => {
  if (e.target.id === "panicModal") closePanic();
});

/* ---------- 启动时恢复数据 ---------- */
(function init(){
  const cap = LS.get("capital", null);
  if (cap) $("#inpCapital").value = cap;

  const check = LS.get("check", null);
  if (check){
    if (check.q1) document.querySelector(`input[name="q1"][value="${check.q1}"]`)?.click();
    if (check.q2) document.querySelector(`input[name="q2"][value="${check.q2}"]`)?.click();
    if (check.q3) document.querySelector(`input[name="q3"][value="${check.q3}"]`)?.click();
    if (check.q5) document.querySelector(`input[name="q5"][value="${check.q5}"]`)?.click();
    if (check.q6) document.querySelector(`input[name="q6"][value="${check.q6}"]`)?.click();
    if (check.risk) $("#inpRisk").value = check.risk;
  }

  updatePosition();
  updateSL();
  evaluateChecklist();
})();
