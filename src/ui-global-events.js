// ===== UI Layer (交互层·全局事件绑定) =====
/* ---------- 绑定 ---------- */
/* Agent 状态条：记忆条数 + 进行中目标进度 */
function updateAgentStatus(){
  const el=$("#agentStatus"); if(!el) return;
  const cfg=getCfg()||{};
  const m=getMemories().length;
  const g=activeGoal();
  const done = g? g.steps.filter(s=>s.done).length : 0;
  const parts=[t("agent.memPrefix","工作记忆 ")+m+t("unit.entries"," 条")];
  if(cfg.agentLoops) parts.push(t("agent.normalLoops","普通循环")+cfg.agentLoops+t("agent.loopsUnit","轮"));
  if(cfg.agentGoalLoops) parts.push(t("agent.goalLoops","目标循环")+cfg.agentGoalLoops+t("agent.loopsUnit","轮"));
  if(cfg.toolWhitelist) parts.push(t("agent.toolWhitelist","工具白名单(")+cfg.toolWhitelist.split(/[,\s\u3000]+/).filter(Boolean).length+t("agent.toolCount","个)"));
  else parts.push(t("agent.toolAllOpen","工具全开放"));
  if(!(cfg.agentAutoConfirm!==false)) parts.push(t("agent.dangerConfirm","危险操作需确认"));
  if(g) parts.push(t("agent.goalPrefix","目标「")+g.title+"」("+done+"/"+g.steps.length+")");
  else parts.push(t("agent.noActiveGoal","无进行中目标"));
  el.textContent = parts.join(" · ");
}
/* 查看工作记忆：在当前场景对话里以助手消息列出 */
function showMemories(){
  const hist=getChat(active);
  const mems=getMemories();
  const lines = mems.length ? mems.map(m=>"- ["+(m.scope==="global"?t("agent.globalScope","全局"):(SCENARIOS[m.scope]?SCENARIOS[m.scope].name:m.scope))+"] "+m.text+"（id:"+m.id+"）").join("\n") : t("agent.noMemoryHint","（暂无记忆。对我说「记住：xxx」或在对话中让我用 remember 工具记住即可）");
  hist.push({role:"assistant", content:t("agent.memTitle","工作记忆（")+mems.length+t("agent.memTitleSuffixN"," 条）：\\n")+lines});
  trimChatHist(hist);
  save(PREFIX+"chat_"+active, hist); renderChat(); scrollChat();
}
$("#btnExport").onclick = doExport; // v1.14 生物识别门禁移除，导出直接执行
$("#btnExportCSV").onclick = doExportCSV;
$("#btnExportMD").onclick = doExportMD;
$("#btnImport").onclick = ()=> $("#fileInput").click();
$("#fileInput").onchange = e=>{ if(e.target.files[0]) doImport(e.target.files[0]); e.target.value=""; };
$("#btnClear").onclick = doClear;
$("#btnIdbRestore").onclick = doIdbRestore;
/* 系统级消息中心：顶栏按钮交互（替代 v1.4 banner 横幅）
 * v3.7.156 修「面板永远打不开」：markup 里 #msgPanel 常驻 u-hidden（display:none），
 * 旧逻辑却只切内联 style.display —— 内联 "" 压不过 class，面板从第一次打开起就
 * 一直是 display:none。状态源统一改为 u-hidden 类（与 B5 顶栏溢出面板同口径：
 * 「面板用 is-open 类开合，不用内联 style」）。 */
$("#btnMessages").onclick = function(e){
  e.stopPropagation();
  const panel = $("#msgPanel");
  if(!panel) return;
  if(panel.classList.contains("u-hidden")){
    renderMsgPanel();
    panel.classList.remove("u-hidden");
    // 万一历史路径留下内联 display:none（内联优先级高于 class），开的时候清掉
    if(panel.style.display) panel.style.display = "";
    // 打开 1s 后标记所有已读（让用户先看到未读高亮）
    setTimeout(function(){
      if(!panel.classList.contains("u-hidden")){
        markAllMessagesRead();
        renderMsgPanel();
      }
    }, 1000);
  } else {
    panel.classList.add("u-hidden");
  }
};
// 点击面板外关闭
document.addEventListener("click", function(e){
  const panel = $("#msgPanel");
  const btn = $("#btnMessages");
  if(panel && !panel.classList.contains("u-hidden") && btn){
    if(!panel.contains(e.target) && !btn.contains(e.target)){
      panel.classList.add("u-hidden");
    }
  }
});
/* ---------- B5（2026-10-26）：窄屏顶栏溢出菜单 ----------
 * 行项**不重写行为**，只把点击转给原按钮 —— 快捷键、可见性判定、状态同步都只有那一份真源；
 * 目标当前不可见（Electron 才有的安装、能力缺失即隐藏的入口）时行项一起隐掉，
 * 否则就是本仓反复踩过的"点了没反应"。面板用 is-open 类开合（不用内联 style，窄屏基线由 CSS 决定）。 */
function syncTopbarMoreItems(){
  const panel = $("#topbarMorePanel");
  if(!panel) return 0;
  let shown = 0;
  Array.prototype.forEach.call(panel.querySelectorAll("[data-fold-target]"), function(row){
    const id = row.getAttribute("data-fold-target");
    const target = document.getElementById(id);
    /* ⚠️ 不能用 getComputedStyle(target).display 判可见 —— 被收起的按钮在窄屏**本来**就是
       display:none（那正是本功能在做的事），照 display 判会把每一行都标成隐藏，
       于是"打开菜单却是空的"（真浏览器实测过这一步）。
       这里只看应用层的"能力/状态"信号：hidden 属性、u-hidden 工具类、
       以及安装入口专用的 .show（未捕获 beforeinstallprompt 时不给点）。 */
    let vis = false;
    if(target){
      vis = !target.hidden
        && !target.classList.contains("u-hidden")
        && !(target.classList.contains("install-btn") && !target.classList.contains("show"));
    }
    if(vis){ row.removeAttribute("hidden"); shown++; }
    else row.setAttribute("hidden", "");
  });
  return shown;
}
function setTopbarMoreOpen(open){
  const panel = $("#topbarMorePanel");
  const btn = $("#btnMore");
  if(!panel || !btn) return false;
  const on = !!open;
  if(on) syncTopbarMoreItems();
  if(on) panel.classList.add("is-open"); else panel.classList.remove("is-open");
  btn.setAttribute("aria-expanded", on ? "true" : "false");
  return on;
}
const _btnTopbarMore = $("#btnMore");
if(_btnTopbarMore){
  _btnTopbarMore.onclick = function(e){
    e.stopPropagation();
    const panel = $("#topbarMorePanel");
    setTopbarMoreOpen(!(panel && panel.classList.contains("is-open")));
  };
}
const _topbarMorePanel = $("#topbarMorePanel");
if(_topbarMorePanel){
  _topbarMorePanel.onclick = function(e){
    const row = e.target && e.target.closest ? e.target.closest("[data-fold-target]") : null;
    if(!row || row.hasAttribute("hidden")) return;
    const target = document.getElementById(row.getAttribute("data-fold-target"));
    setTopbarMoreOpen(false);
    if(target) target.click();
  };
}
document.addEventListener("click", function(e){
  const panel = $("#topbarMorePanel");
  const btn = $("#btnMore");
  if(!panel || !panel.classList.contains("is-open")) return;
  if(panel.contains(e.target) || (btn && btn.contains(e.target))) return;
  setTopbarMoreOpen(false);
});
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape") return;
  setTopbarMoreOpen(false);
  _helpMenuClose();   /* B6：Esc 收帮助菜单（复用同一口子，不新开监听） */
});
// 空态引导按钮委托（data-empty-action）：与快捷键 N 同款行为——切场景 + 聚焦新建表单
document.addEventListener("click", function(e){
  const act = e.target && e.target.closest ? e.target.closest("[data-empty-action]") : null;
  if(!act) return;
  const action = act.getAttribute("data-empty-action");
  if(action === "new-task"){
    /* 本次（2026-10-18）补 "tasks"：任务中心（看板/待办）页没有内联新建表单，
       #taskForm 只存在于场景页 —— 不切场景的话这个按钮点了只是重渲染一次，看着像没反应。 */
    if(active==="overview"||active==="stats"||active==="recycle"||active==="tasks"){ setActive("office"); }
    render(); focusTaskTitleInput();
  }
});
/* 形态 A B6：帮助菜单 + 专注模式（用户 11-14 裁「加专注模式按钮」+「一组帮助菜单」）。
   菜单四项全部转发既有真入口，不自造面板 —— B1 之所以把 mi 留空，就是不做空窗假控件：
     快捷键说明 → openCmd()（命令面板本就带快捷键提示，同源不重写）
     诊断报告 → openDiagIssue()（src/ui-backup-stats.js 既有）
     用户手册 → 仓库 docs/user-manual.md 外链（应用内无手册页，不伪造本地页）
     关于本应用 → openDrawer() + _switchSetTab("set-about")（设置页既有 #set-about 卡）
   专注态 = body.is-focus；与页面驱动（body:has(...) 八条）在 CSS 层取并集，互不覆盖。 */
function _helpMenuEls(){ return { menu: $("#helpMenu"), btn: $("#btnHelpMenu") }; }
function _helpMenuOpen(){
  const el = _helpMenuEls(); if(!el.menu || !el.btn) return;
  el.menu.hidden = false; el.btn.setAttribute("aria-expanded", "true");
  const first = el.menu.querySelector(".help-item"); if(first) first.focus();
}
function _helpMenuClose(){
  const el = _helpMenuEls(); if(!el.menu || el.menu.hidden) return;
  el.menu.hidden = true; if(el.btn) el.btn.setAttribute("aria-expanded", "false");
}
function _helpMenuToggle(){
  const el = _helpMenuEls(); if(!el.menu) return;
  if(el.menu.hidden) _helpMenuOpen(); else _helpMenuClose();
}
function _focusOn(){ return document.body.classList.contains("is-focus"); }
function _applyFocus(on){
  document.body.classList.toggle("is-focus", !!on);
  const b = $("#btnFocus"); if(b) b.setAttribute("aria-pressed", on ? "true" : "false");
  /* 存布尔：save/load 走 JSON，存字符串会变成 '"1"'，读回不是同一件事 */
  save(PREFIX + "form_a_focus", !!on);
}
function _helpRun(item){
  _helpMenuClose();
  if(item === "hotkeys"){ if(typeof openCmd === "function") openCmd(); return; }
  if(item === "diag"){ if(typeof openDiagIssue === "function") openDiagIssue(); return; }
  if(item === "manual"){
    window.open("https://github.com/Levango7/Interaction/blob/main/docs/user-manual.md", "_blank", "noopener");
    return;
  }
  if(item === "about"){
    if(typeof openDrawer === "function") openDrawer();
    if(typeof _switchSetTab === "function") _switchSetTab("set-about");
  }
}
/* 冷启动按持久化恢复专注态：只读应用，不写回（否则每次启动白触发一次同步） */
(function(){
  try{
    if(load(PREFIX + "form_a_focus", false) === true){
      document.body.classList.add("is-focus");
      const b = $("#btnFocus"); if(b) b.setAttribute("aria-pressed", "true");
    }
  }catch(_e){ /* 存储不可用 ⇒ 默认非专注态 */ }
})();
/* 形态 A B2（功能设计 §2）：data-action 委托表 —— 形态 A 新增控件统一走这张表，
   既有绑定（data-rail-done / data-empty-action 等）原路径不动（B4 起 data-rail-tab 分页
   已退役，右栏折叠改走本表 faRrSec）。
   批八：tabbar 整条删除，faChatFocus / faTabSwitch / faTabAdd / faTabClose / faRailToggle
   五个发射点随之归零，handler 同步删除（双向包含门禁不许留死键）。
   覆盖门禁：scripts/lint-bindings.mjs 扫 HTML＋src 发射并集 ⇄ 本表键集双向包含。 */
const FORM_A_ACTIONS = {
  /* B3：底部 composer 折叠键（__aiPanelToggle 由 src/ai-retry.js bindChatPanel 暴露） */
  faCmpToggle: function(){ const t = window.__aiPanelToggle; if(typeof t === "function") t(); },
  /* B4：右栏分节折叠键（_railSecToggle 由 src/render-widgets.js 定义） */
  faRrSec: function(el){ _railSecToggle(el.getAttribute("data-rr-sec")); },
  /* B6：帮助菜单开合 + 专注态切换（§8 待决② 与 B4 遗留两条结案，用户 11-14 裁） */
  faMenuOpen: function(){ _helpMenuToggle(); },
  faFocusToggle: function(){ _applyFocus(!_focusOn()); }
};
document.addEventListener("click", function(e){
  const act = e.target && e.target.closest ? e.target.closest("[data-action]") : null;
  if(act){
    const name = act.getAttribute("data-action");
    /* B6：除帮助按钮自己外，点任何 action 都先收菜单（避免浮层悬着） */
    if(name !== "faMenuOpen") _helpMenuClose();
    const fn = FORM_A_ACTIONS[name];
    if(fn){ fn(act, e); return; }
  }
  /* B6：帮助菜单项走独立分派 —— 四个动作是一次性转发，不进 FORM_A_ACTIONS 键表，
     否则 lint-bindings 会让它们看起来像可绑定的通用 action。 */
  const hi = e.target && e.target.closest ? e.target.closest("[data-help-item]") : null;
  if(hi){ _helpRun(hi.getAttribute("data-help-item")); return; }
  _helpMenuClose();
});
// 全部已读 / 清空
$("#msgMarkAllRead").onclick = function(){ markAllMessagesRead(); renderMsgPanel(); };
$("#msgClearAll").onclick = function(){ clearMessages(); };
// 消息操作按钮（事件委托：执行 action.fn 全局函数并关闭面板）
$("#msgList").addEventListener("click", function(e){
  const msgEl = e.target;
  if(msgEl && msgEl.classList && msgEl.classList.contains("msg-item-action")){
    const fn = msgEl.getAttribute("data-msg-fn");
    const id = msgEl.getAttribute("data-msg-id");
    if(fn && typeof window[fn] === "function"){
      try{ window[fn](); }catch(err){ /* noop */ }
    }
    if(id) markMessageRead(id);
    const panel = $("#msgPanel");
    if(panel) panel.classList.add("u-hidden"); // v3.7.156：与开合同口径（类，不内联）
  }
});
// 启动时刷新角标状态（确保刷新后未读数正确）
updateMsgBadge();
/* v1.4-C 数据导入导出增强：导出预览 / 导入 CSV / 导出记录 CSV */
$("#btnExportPreview").onclick = openExportPreview;
$("#btnExportPreviewConfirm").onclick = doExportCSV;
$("#btnExportPreviewCancel").onclick = closeExportPreview;
$("#exportPreviewOverlay").onclick = closeExportPreview;
$("#btnImportCSV").onclick = ()=> $("#csvFileInput").click();
$("#csvFileInput").onchange = e=>{ if(e.target.files[0]) previewImportCSV(e.target.files[0]); e.target.value=""; };
$("#btnCsvImportConfirm").onclick = doImportCSV;
$("#btnCsvImportCancel").onclick = cancelImportCSV;
$("#csvImportOverlay").onclick = cancelImportCSV;
$("#btnExportRecsCSV").onclick = doExportRecsCSV;
// 设置按钮 id="btnGear" 已迁移到侧栏尾部，点击由 renderSide 的 data-gear 事件委托接管
$("#drawerClose").onclick = closeDrawer;
// v1.9.6：AI 配置 / 插件市场子页页头的返回按钮（与 #drawerClose 同语义）
$$("#drawer .drawer-close").forEach(b=>{ b.onclick = closeDrawer; });
$("#overlay").onclick = closeDrawer;
$("#cfgSave").onclick = saveCfg;
/* v3.7.32：把「填完 base+key 一键拉可用模型」暴露成交互 —— 评审 P0-3
   （docs/evaluation-product-2026-10-16.md 第五节）。
   服务端拉取能力**早就在测试连接里**（下面那段 `GET {base}/v1/models`，还拿列表校验
   「用户填的模型名在不在列表里」），但那条链路只服务于**校验**：填错了才告诉你错了。
   这里把它反过来用：点一下「扫描模型」→ 拉列表 → 填进 `<datalist>`。
   用 datalist 而不是把 input 换成 select：用户既能下拉挑、**也能继续手输**
   （有些代理的 /models 不全、或模型名带后缀），不锁死输入。
   按钮按 `wdProbe` 的既有模式 **JS 注入**，不碰静态 HTML 真相源。 */
function injectModelScanner(){
  const input = $("#cfgModel");
  if(!input || $("#cfgScanModels")) return;          // 没有输入框 / 已注入过 → 不重复
  const dl = document.createElement("datalist");
  dl.id = "cfgModelList";
  input.insertAdjacentElement("afterend", dl);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "cfgScanModels";
  btn.className = "addbtn sm";
  btn.textContent = t("settings.scanModels", "扫描模型");
  dl.insertAdjacentElement("afterend", btn);
  input.setAttribute("list", "cfgModelList");
  btn.onclick = async function(){
    if(btn.disabled) return;
    const ap = (typeof getActiveProfile === "function") ? getActiveProfile() : null;
    /* base/key 优先取表单当前值（用户可能改了还没保存），回退到 active profile */
    const base = String((($("#cfgBase") && $("#cfgBase").value) || (ap && ap.base) || "")).trim().replace(/\/+$/, "");
    const key = String((($("#cfgKey") && $("#cfgKey").value) || (ap && ap.key) || "")).trim();
    if(!base){ toast(t("settings.scan.noBase", "先填 Base URL 再扫描"), "warn"); return; }
    if(!key){ toast(t("settings.scan.noKey", "先填 API Key 再扫描（拉模型列表也要鉴权）"), "warn"); return; }
    await withLoading(btn, (async function(){
      let r;
      try{
        r = await fetch(base + "/v1/models", { method: "GET", headers: { "Authorization": "Bearer " + key } });
      }catch(e){ r = { ok: false, status: 0, error: (e && e.message) || "" }; }
      /* 失败**分情形**给可执行提示 —— 评审里"把 hint 做成可执行"的要求 */
      if(!r || !r.ok){
        const s = r ? r.status : 0;
        const msg = (s === 401 || s === 403)
          ? t("settings.scan.badKey", "Key 无效或没有权限（HTTP {s}）—— 检查 Key 后重试").replace("{s}", String(s))
          : (s === 404
              ? t("settings.scan.noEndpoint", "该 Base 没有 /v1/models（HTTP 404）—— 可先手填模型名，再用「测试连接」校验")
              : t("settings.scan.fail", "拉取失败（HTTP {s}）—— 稍后重试，或先手填模型名").replace("{s}", String(s || 0)));
        toast(msg, "warn", 6000);
        return;
      }
      let j = {};
      /* 解析失败 ≠ 没有模型：**必须让用户看见**。v3.7.132：原写法 `catch(_e){}` 是空 catch，
         被 empty-catch 棘轮判为新增 P0（CI 红的那条）—— 但病因不是"语法上空"，
         而是"失败不可见"：Base 返回登录页 / 被代理拦截时，用户只会看到
         "没返回模型列表"，完全不知该往哪查。所以接进 warn 分支，而不是吞掉。 */
      try{ j = await r.json(); }
      catch(_e){
        toast(t("settings.scan.badJson", "Base 返回的不是合法 JSON（可能是登录页或代理拦截）—— 检查 Base，或用「测试连接」看更细的判定"), "warn", 6000);
        return;
      }
      const ids = (j && Array.isArray(j.data)) ? j.data.map(function(x){ return x && x.id; }).filter(Boolean) : [];
      if(!ids.length){ toast(t("settings.scan.empty", "Base 可达，但 /v1/models 没返回模型列表 —— 可先手填模型名"), "warn"); return; }
      dl.innerHTML = sanitizeHtml(ids.map(function(id){ return '<option value="' + esc(id) + '"></option>'; }).join(""));
      /* 当前值不在列表里 → 自动选第一个（用户可改）；**已在列表里则保持原值**，不替用户做主 */
      const cur = String(input.value || "").trim();
      if(!cur || ids.indexOf(cur) === -1) input.value = ids[0];
      toast(t("settings.scan.ok", "拉到 {n} 个可用模型，已填入下拉；当前选中 {m}")
        .replace("{n}", String(ids.length)).replace("{m}", input.value), "ok");
    })());
  };
}
/* DOM 就绪后注入一次（drawer 的静态 HTML 在 agent-workbench.html，这里只加按钮） */
injectModelScanner();

// v3.1.2 A-档：测试连接按钮——发 1-token 探测请求同时验证 base+key+model 三要素
$("#cfgTestConn").onclick = async function(){
  const btn = this;
  if(btn.disabled) return;
  const ap = (typeof getActiveProfile === "function") ? getActiveProfile() : null;
  if(!ap || !ap.base){ toast(t("settings.testConn.noBase", "未配置 Base URL"), "warn"); return; }
  if(!ap.key){ toast(t("settings.testConn.noKey", "未配置 API Key"), "warn"); return; }
  if(!ap.model){ toast(t("settings.testConn.noModel", "未配置 Model"), "warn"); return; }
  await withLoading(btn, (async function(){
    // 先尝试 GET {base}/v1/models（最轻量：仅鉴权）；失败时降级用 chat/completions 探测
    const base = String(ap.base).replace(/\/+$/, "");
    const headers = { "Authorization": "Bearer " + ap.key };
    let r;
    try{
      r = await fetch(base + "/v1/models", { method: "GET", headers: headers });
    }catch(e){
      r = { ok: false, status: 0, error: e && e.message || t("api.networkError","网络错误") };
    }
    let ok = r && r.ok;
    let msg = "";
    let status = r ? r.status : 0;
    let modelOk = true;
    /* v3.7.132：区分「连接本身没通」与「连接通了、只是模型名不对」——
       此前二者共用 ok=false，导致 modelMissing 那条文案**永远显示不出来**（被兜底分支覆盖），
       用户看到的永远是笼统的「连接失败：HTTP xxx」。 */
    let modelFailed = false;
    if(!ok){
      // 降级用 chat/completions max_tokens:1 探（验证 key 真能落到模型）
      try{
        const r2 = await fetch(base + "/chat/completions", {
          method: "POST", headers: Object.assign({}, headers, { "Content-Type": "application/json" }),
          body: JSON.stringify({ model: ap.model, messages: [{ role: "user", content: "hi" }], max_tokens: 1, stream: false })
        });
        ok = r2.ok; status = r2.status;
        if(ok){
          const j = await r2.json().catch(function(){ return {}; });
          modelOk = !!(j && (j.choices || j.model));
          msg = t("settings.testConn.okViaChat", "✓ 连接成功（模型响应：{model}）").replace("{model}", (j && j.model) || ap.model);
        }
      }catch(e2){
        // 两个都失败
        toast(t("settings.testConn.fail", "连接失败：") + (status ? " HTTP " + status : "") + " " + (e2 && e2.message || r && r.error || ""), "error", 6000);
        return;
      }
    } else {
      // /v1/models 成功：再确认模型名在模型列表里（若返回了 data 数组）
      try{
        const j = await r.json().catch(function(){ return {}; });
        const list = (j && Array.isArray(j.data)) ? j.data.map(function(x){ return x && x.id; }).filter(Boolean) : [];
        if(list.length && list.indexOf(ap.model) === -1){
          // 降级试一次 chat 探测（某些代理 /models 不全）
          try{
            const r2 = await fetch(base + "/chat/completions", {
              method: "POST", headers: Object.assign({}, headers, { "Content-Type": "application/json" }),
              body: JSON.stringify({ model: ap.model, messages: [{ role: "user", content: "hi" }], max_tokens: 1, stream: false })
            });
            if(r2.ok){
              ok = true; modelOk = true;
              /* 走的是 chat 探测 → 文案也必须说"模型响应"，别冒充"列表里核过" */
              msg = t("settings.testConn.okViaChat", "✓ 连接成功（模型响应：{model}）").replace("{model}", ap.model);
            }
            else { ok = false; status = r2.status; modelFailed = true; }
          }catch(_e){ ok = false; modelFailed = true; }
        } else if(list.indexOf(ap.model) >= 0){
          modelOk = true;
        }
        /* v3.7.132：**列表为空 ≠ 模型可访问**。原实现在 list 为空时落到同一个"模型可访问"文案，
           等于宣称一件从未校验的事（口号比事实大）。空列表单独说清楚，别让用户以为验过了。
           已经由 chat 探测写过 msg 的（`okViaChat`）不再覆盖 —— 否则又是"文案与验证方式不符"。 */
        if(!msg){
          msg = (list.length === 0)
            ? t("settings.testConn.okNoList", "✓ 连接成功：base 可达、Key 有效（服务端未返回模型列表，模型名未校验）")
            : t("settings.testConn.ok", "✓ 连接成功：base 可达、Key 有效、模型 {model} 可访问").replace("{model}", ap.model);
        }
      }catch(_e){
        msg = t("settings.testConn.okNoList", "✓ 连接成功：base 可达、Key 有效（服务端未返回模型列表，模型名未校验）");
      }
    }
    if(ok && modelOk){ toast(msg, "ok", 4000); }
    /* 黄色＝base 与 Key 都通过了、只差模型名；红色才是"连接本身没通"。
       这两档的区分正是本按钮的价值所在（用户该改 Key 还是该改模型名，一目了然）。 */
    else if(modelFailed){ toast(t("settings.testConn.modelMissing", "Base + Key 通过，但模型 {model} 不在 /v1/models 列表中（HTTP {status}）").replace("{model}", ap.model).replace("{status}", String(status)), "warn", 5000); }
    else if(!ok){ toast(t("settings.testConn.fail", "连接失败：") + " HTTP " + status, "error", 6000); }
    else { toast(msg, "warn", 5000); }
  })());
};
$("#cfgProfileSelect").onchange = e => switchProfile(e.target.value);
AppBridge._switchSetTab = _switchSetTab;
/* v2.0.3：设置页分区导航切换（独立导航栏 .set-nav-btn，点击切换下方 card 显示） */
function _switchSetTab(tabId){
  $$("#drawer .set-nav-btn[data-set-tab]").forEach(function(b){
    b.classList.toggle("active", b.getAttribute("data-set-tab") === tabId);
  });
  /* 标记 card 不限定 data-page：初始加载时 #drawer 尚无 data-page，
     若限定 [data-page=settings] 会漏标，导致首次打开设置页所有 card 全隐藏 */
  $$("#drawer .set-card").forEach(function(c){ c.classList.toggle("set-tab-active", c.id === tabId); });
  if(tabId === "set-integration") renderIntegrationPanel();
  if(tabId === "set-data"){ renderAutoBackupMeta(); renderStorageUsage(); } // v3.1.2 B-档：刷新备份元信息；v3.4.7 批次四：存储用量仪表
  if(tabId === "set-notify") renderNotifyPermissionMeta(); // v3.1.2 B-档：刷新浏览器通知权限状态
  const d = $("#drawer"); if(d) d.scrollTop = 0;
}

// v3.1.2 B-档：渲染浏览器通知权限状态（granted / default / denied / unsupported）+ 拒绝时给引导
function renderNotifyPermissionMeta(){
  const el = $("#notifyPermissionMeta"); if(!el) return;
  let perm = "unsupported";
  try{ perm = (typeof Notification !== "undefined") ? Notification.permission : "unsupported"; }catch(_e){}
  if(perm === "granted"){
    el.innerHTML = '<span class="u-text-ok">●</span> ' + t("notify.perm.granted","浏览器通知已授权——到期任务将弹出系统通知");
  }else if(perm === "denied"){
    el.innerHTML = '<span class="u-text-danger">●</span> ' + t("notify.perm.denied","浏览器通知被拒绝——提醒将降级为页面内 toast。如需系统通知，请在浏览器地址栏左侧的站点权限中「允许通知」后刷新");
  }else if(perm === "default"){
    el.innerHTML = '<span class="u-text-warn">●</span> ' + t("notify.perm.default","浏览器通知未授权——首次提醒时会弹出授权请求；授权后系统通知可用");
  }else{
    el.innerHTML = '<span class="u-text-muted">●</span> ' + t("notify.perm.unsupported","当前环境不支持浏览器通知——提醒将降级为页面内 toast");
  }
}

// v3.1.2 B-档：渲染自动备份元信息（上次快照时间 + 快照大小）
function renderAutoBackupMeta(){
  const el = $("#autoBackupMeta"); if(!el) return;
  try{
    const raw = localStorage.getItem(PREFIX + "autobackup");
    if(!raw){ el.textContent = t("dataMgmt.autoBackupMeta.none","尚未生成自动备份"); return; }
    const j = JSON.parse(raw);
    const ts = j._ts || 0;
    const d = ts ? new Date(ts) : null;
    const when = d ? (d.getFullYear()+"-"+(d.getMonth()+1).toString().padStart(2,"0")+"-"+d.getDate().toString().padStart(2,"0")+" "+d.getHours().toString().padStart(2,"0")+":"+d.getMinutes().toString().padStart(2,"0")) : "";
    // 快照大小：去掉 _ts 键后估算业务数据体积
    const bizBytes = raw.length - (JSON.stringify({_ts:ts}).length);
    const size = bizBytes > 1024*1024 ? (bizBytes/(1024*1024)).toFixed(1)+" MB" : (bizBytes > 1024 ? (bizBytes/1024).toFixed(0)+" KB" : bizBytes+" B");
    el.textContent = t("dataMgmt.autoBackupMeta.text","上次备份：{time} · 体积 {size}").replace("{time}", when).replace("{size}", size);
  }catch(_e){ el.textContent = t("dataMgmt.autoBackupMeta.err","自动备份元信息读取失败"); }
}

/* ---------- v3.4.7 批次四：存储用量仪表（容量横条 + Top5 大 key + 三档阈值） ----------
 * 此前用户对 5MB 配额完全盲（无 navigator.storage.estimate 调用、无按 key 体积统计）。
 * 口径说明：localStorage 在浏览器实际限 ~5MB；navigator.storage.estimate 反映的是
 * IDB/Cache 的配额（通常 GB 级）——两者不是一回事。横条以 localStorage 字节为主口径
 * （同步逐 key 统计，200+ 键 <10ms），estimate 仅在可用时作参考行展示。 */
function _fmtBytes(n){
  if(n >= 1024*1024) return (n/(1024*1024)).toFixed(1) + " MB";
  if(n >= 1024) return (n/1024).toFixed(0) + " KB";
  return n + " B";
}
function renderStorageUsage(){
  const card = $("#storageUsageCard"); if(!card) return;
  const totalEl = $("#storageUsageTotal"), fillEl = $("#storageUsageFill"), topEl = $("#storageUsageTop");
  if(!totalEl || !fillEl || !topEl) return;
  const LS_LIMIT = 5 * 1024 * 1024; // localStorage 常用配额（保守口径）
  // 逐 key 字节统计（getItem 返回的 UTF-16 字符串——中英混合下 2 字节/字符更准，与实际存储一致）
  let totalBytes = 0;
  const sizes = [];
  try{
    for(let i = 0; i < localStorage.length; i++){
      const k = localStorage.key(i);
      if(!k) continue;
      const v = localStorage.getItem(k);
      const bytes = v ? v.length * 2 : 0; // UTF-16 每字符 2 字节
      totalBytes += bytes;
      sizes.push({ k, bytes });
    }
  }catch(e){ /* R-2 消解：原为全静默「遍历失败时显示空态」。这条更危险 —— 空态会让用户以为**存储是空的**，而实际可能是「有数据但读不出来」，占用进度条还停在 0%，与「快满了」正好相反。控制流不变（照旧按已累加的部分算百分比），只把失败留痕。 */ try{ if(typeof pushDiag==="function") pushDiag("warn","storage usage scan failed（占用百分比可能偏低）: "+((e&&e.message)||e),{where:"_renderStorageBar"}); }catch(_){} }
  const pct = Math.min(100, Math.round(totalBytes / LS_LIMIT * 100));
  // 阈值三档：<70% 正常 / ≥70% warn / ≥85% danger
  fillEl.style.width = pct + "%";
  fillEl.classList.toggle("warn", pct >= 70 && pct < 85);
  fillEl.classList.toggle("danger", pct >= 85);
  totalEl.textContent = _fmtBytes(totalBytes) + " / ~" + _fmtBytes(LS_LIMIT) + " · " + pct + "%";
  // Top 5 大 key
  sizes.sort(function(a, b){ return b.bytes - a.bytes; });
  topEl.innerHTML = "";
  sizes.slice(0, 5).forEach(function(s){
    const share = totalBytes ? Math.round(s.bytes / totalBytes * 100) : 0;
    const row = document.createElement("div");
    row.className = "storage-usage-row";
    row.innerHTML = '<span class="k">' + esc(s.k) + '</span><span class="sz">' + _fmtBytes(s.bytes) +
      '</span><span class="pct-bar"><span class="pct-fill" style="width:' + share + '%"></span></span>';
    topEl.appendChild(row);
  });
  // 参考行：estimate 可用时展示（IDB 配额，非 localStorage——两个口径，防误读）
  try{
    if(navigator.storage && typeof navigator.storage.estimate === "function"){
      navigator.storage.estimate().then(function(est){
        if(est && est.quota && est.usage !== undefined){
          const ref = document.createElement("div");
          ref.className = "storage-usage-row u-fs-3xs";
          ref.innerHTML = '<span class="k">' + esc(t("dataMgmt.storageEstimateRef","参考：应用总存储（含 IndexedDB）")) + '</span><span class="sz">' + _fmtBytes(est.usage) + " / " + _fmtBytes(est.quota) + "</span>";
          topEl.appendChild(ref);
        }
      }).catch(function(){ /* estimate 失败静默 */ });
    }
  }catch(_e2){ /* navigator.storage 不可用（老环境）静默 */ }
}

/* ---------- v3.1：集成中心面板渲染 ---------- */
function renderIntegrationPanel(){
  const panel = $("#integrationPanel");
  if(!panel) return;
  const providers = [
    {name:"notion", label:"Notion", desc:t("int.notionDesc","验证 Notion Integration Token（笔记 / 任务同步尚未接入）"), connectFn:"notionConnect", disconnectFn:"notionDisconnect", pushFn:"notionPushTasks"},
    {name:"linear", label:"Linear", desc:t("int.linearDesc","验证 Linear API Key（任务同步尚未接入）"), connectFn:"linearConnect", disconnectFn:"linearDisconnect", pushFn:"linearPushTasks"},
    {name:"jira", label:"Jira", desc:t("int.jiraDesc","验证 Token 并推送任务到项目（仅桌面版可用：Atlassian 不回 CORS 头，浏览器形态请求发不出去）；凭据随应用数据加密落盘"), connectFn:"jiraConnect", disconnectFn:"jiraDisconnect", pushFn:"jiraPushTasks"},
    {name:"slack", label:"Slack", desc:t("int.slackDesc","群机器人 Incoming Webhook · 推送通知（仅桌面版可用：Slack webhook 不回 CORS 头，浏览器形态发不出去）；凭据仅本次会话，刷新即失效"), connectFn:"slackConnect", disconnectFn:"slackDisconnect", ephemeral:true},
    {name:"feishu", label:t("int.feishuLabel","飞书"), desc:t("int.feishuDesc","群机器人 webhook · 推送通知（凭据仅本次会话，刷新即失效）"), connectFn:"feishuConnect", disconnectFn:"feishuDisconnect", ephemeral:true},
    {name:"dingtalk", label:t("int.dingtalkLabel","钉钉"), desc:t("int.dingtalkDesc","群机器人 webhook · 推送通知（凭据仅本次会话，刷新即失效）"), connectFn:"dingtalkConnect", disconnectFn:"dingtalkDisconnect", ephemeral:true},
    {name:"calendar", label:t("appPage.calview", "日历"), desc:t("int.calendarDesc","验证日历凭据（日程同步尚未接入）"), connectFn:"calendarConnect", disconnectFn:"calendarDisconnect"}
  ];
  const rows = providers.map(function(p){
    /* v3.7.66：飞书 / 钉钉是「会话内存态」通道，**不进取 provider 存储**（那里是加密落盘的
       持久凭据，与"绝不落盘"的决定冲突），状态改从 notifyHookGet 读。 */
    if(p.ephemeral){
      const hk = (typeof notifyHookGet === "function") ? notifyHookGet(p.name) : { configured:false };
      /* 钉钉的 webhook 不回 CORS 头（实测），浏览器里发不出去 → 只有主进程发送可用时才开放。
         不可用时按钮禁用并写清原因，别给一个"连上了但其实没连"的入口。 */
      const usable = (typeof notifyChannelAvailable === "function") ? notifyChannelAvailable(p.name) : true;
      const on = usable && !!hk.configured;
      const st = !usable ? t(notifyUnavailableKey(p.name), "当前形态不可用")
        : on ? (t("int.sessionOn","本会话已配置") + (hk.hasSecret ? t("int.signed"," · 加签") : "") + (hk.urlHint ? " · " + hk.urlHint : ""))
        : t("int.notConnected","未连接");
      const btn = !usable
        ? '<button type="button" class="addbtn sm" disabled title="' + esc(notifyUnavailableHint(p.name)) + t("p4.html.intConnDisabled",">连接（当前形态不可用）</button>")
        : on
        ? '<button type="button" class="addbtn sm int-disc" data-int-disc="' + p.name + t("p4.html.intDiscBtn","\">断开</button>")
        : '<button type="button" class="addbtn sm int-conn" data-int-conn="' + p.name + t("p4.html.intConnBtn","\">连接</button>");
      return '<div class="int-row ' + (on ? "int-on" : "int-off") + '">' +
        '<div class="int-info"><div class="int-label">' + esc(p.label) + '</div><div class="int-desc">' + esc(p.desc) + '</div></div>' +
        '<div class="int-status">' + esc(st) + '</div>' +
        '<div class="int-action">' + btn + '</div>' +
        '</div>';
    }
    // v3.1.1 修复：原用一个不存在的 getProvider 全局函数，状态恒为「未连接」；真实函数为 integrationGetProvider。
    // calendar 的注册名是具体日历类型（google_calendar / outlook_calendar），需按两个名字兜底查询。
    let prov = null;
    try{ prov = integrationGetProvider(p.name); }catch(e){ prov = null; }
    if(!prov && p.name === "calendar"){
      try{ prov = integrationGetProvider(INTEGRATION_TYPES.GOOGLE_CALENDAR) || integrationGetProvider(INTEGRATION_TYPES.OUTLOOK_CALENDAR); }catch(e){ prov = null; }
    }
    const enabled = !!(prov && prov.enabled);
    /* v3.7.79：Jira 仅桌面版可达（Atlassian 不回 CORS 头）——浏览器形态连接按钮禁用并写明原因，
       别给一个"连上了但每次请求都失败"的入口。 */
    const jiraLocked = (p.name === "jira") && (typeof jiraHasRelay === "function") && !jiraHasRelay();
    const statusCls = (enabled && !jiraLocked) ? "int-on" : "int-off";
    const verified = !!(prov && prov.config && prov.config._verified);
    const statusText = jiraLocked ? t("int.desktopOnly","仅桌面版可用")
      : enabled ? (t("int.connected","已连接") + (verified ? t("int.verified"," · 已验证") : t("int.unverified"," · 未验证"))) : t("int.notConnected","未连接");
    /* v3.7.70：已连接且有推送消费点的 provider 多给一个显式动作。
       「推送任务」是本地→远端的单向动作，用户点一下才发生（没有后台自动同步）。 */
    const pushBtn = (enabled && p.pushFn && !jiraLocked)
      ? '<button type="button" class="addbtn sm int-push" data-int-push="' + p.name + t("p4.html.intPushBtn",">推送任务</button>")
      : "";
    const actionBtn = pushBtn + (jiraLocked
      ? '<button type="button" class="addbtn sm" disabled title="' + esc("仅桌面版（Electron）可用：Atlassian 的 REST 端点不回 CORS 头，任何浏览器形态都发不出去") + t("p4.html.intConnDisabled",">连接（当前形态不可用）</button>")
      : enabled
      ? '<button type="button" class="addbtn sm int-disc" data-int-disc="' + p.name + t("p4.html.intDiscBtn","\">断开</button>")
      : '<button type="button" class="addbtn sm int-conn" data-int-conn="' + p.name + t("p4.html.intConnBtn","\">连接</button>"));
    return '<div class="int-row ' + statusCls + '">' +
      '<div class="int-info"><div class="int-label">' + esc(p.label) + '</div><div class="int-desc">' + esc(p.desc) + '</div></div>' +
      '<div class="int-status">' + esc(statusText) + '</div>' +
      '<div class="int-action">' + actionBtn + '</div>' +
      '</div>';
  });
  /* v3.6.5：OpenAPI Key 管理迁至 AI 页·大模型 —— Key 是 AI 机制的凭据，不该混在 Notion/Jira/Slack
     等 IM/办公集成列表里（用户反馈）。AI 侧渲染见 renderOpenApiKeyPanel()（_switchAiTab("ai-llm") 时触发）。 */
  /* v3.7.86 B4：GitHub 设备授权段（Device Flow · 只需 client_id）。
     诚实门控：未配置 client_id 时只有说明与输入框，**不渲染可点的授权按钮**（stub + 活 UI 的反面）；
     轮询为手动按钮（点「检查授权结果」）——不用后台定时器，用户不授权时零打扰。 */
  const ghCfg = (typeof getCfg === "function" && getCfg()) || {};
  const ghCid = String(ghCfg.githubClientId || "").trim();
  const ghAuthed = (typeof githubHasToken === "function") ? githubHasToken() : false;
  let ghHtml = '<div class="int-gh"><div class="int-label">' + esc(t("gh.title", "GitHub 设备授权（Gist 云同步载体）")) + '</div>';
  if(!ghCid){
    ghHtml += '<p class="int-desc">' + esc(t("gh.noClientId", "未配置 client_id：注册 GitHub OAuth App 后把 Client ID 填到下面（Device Flow 不需要 secret、不需要回调服务器）。")) + '</p>';
  } else if(!ghAuthed){
    ghHtml += '<p class="int-desc">' + esc(t("gh.notAuthed", "已配置 client_id，尚未授权。点「开始授权」后在 GitHub 页面确认设备码。")) + '</p>';
  } else {
    const gid = (typeof githubGistId === "function") ? githubGistId() : "";
    ghHtml += '<p class="int-desc">' + esc(t("gh.authed", "已授权（token 设备密钥加密存储）")) + (gid ? esc(t("gh.gistLinked", " · 已绑定 Gist")) : "") + '</p>';
  }
  ghHtml += '<div class="int-gh-row"><input id="ghClientId" class="u-w-full" placeholder="Client ID (Iv1.xxxx)" value="' + esc(ghCid) + '">';
  ghHtml += '<button type="button" class="addbtn sm" id="ghSaveCid">' + esc(t("gh.save", "保存")) + '</button>';
  if(ghCid && !ghAuthed){
    ghHtml += '<button type="button" class="addbtn sm btn-primary" id="ghDevStart">' + esc(t("gh.start", "开始授权")) + '</button>';
    ghHtml += '<button type="button" class="addbtn sm" id="ghDevPoll">' + esc(t("gh.poll", "检查授权结果")) + '</button>';
  }
  if(ghAuthed){
    ghHtml += '<button type="button" class="addbtn sm" id="ghClear">' + esc(t("gh.clear", "断开并清除 token")) + '</button>';
  }
  ghHtml += '</div>';
  ghHtml += '<div id="ghDevInfo" class="int-desc"></div></div>';
  /* v3.7.87 C：WebDAV 云同步段（坚果云等；仅桌面版可达 —— 无 CORS 头）。
     诚实门控：未配置只给说明+输入框；桌面版无中继时提示「仅桌面版」；浏览器形态无动作按钮。
     v3.7.89 修正：原来只有「测试连接/清除/上传/下载」被 wdRelay 门控，**输入框与「保存」是无条件渲染的** ——
     于是浏览器形态一边写着"请用桌面版配置"、一边照样给三个输入框和保存按钮，等于邀请用户配一个
     永远不可能生效的东西（配置写在该 origin 的 localStorage，桌面版是另一个存储）。这与本仓
     「stub + 活 UI = 虚假功能」的规矩冲突。现改为：无中继就只给说明，一个控件都不渲染。 */
  const wdCfg0 = (typeof webdavCfg === "function") ? webdavCfg() : null;
  const wdOn = (typeof webdavConfigured === "function") ? webdavConfigured() : false;
  const wdRelay = (typeof webdavHasRelay === "function") ? webdavHasRelay() : false;
  let wdHtml = '<div class="int-gh"><div class="int-label">' + esc(t("wd.title", "WebDAV 云同步（坚果云等 · 仅桌面版）")) + '</div>';
  if(!wdRelay){
    wdHtml += '<p class="int-desc">' + esc(t("wd.noRelay", "WebDAV 服务不返回 CORS 头，浏览器形态发不出去——请用桌面版（Electron）配置。")) + '</p>';
  } else if(!wdCfg0){
    wdHtml += '<p class="int-desc">' + esc(t("wd.noCfg", "未配置：填 WebDAV 地址（坚果云在「安全选项 → 应用密码」生成），密码与 AI Key 同款设备密钥加密存储。")) + '</p>';
  } else if(!wdOn){
    wdHtml += '<p class="int-desc">' + esc(t("wd.cfgNoPass", "已填地址与应用账号，还差应用密码。")) + '</p>';
  } else {
    wdHtml += '<p class="int-desc">' + esc(t("wd.on", "已配置。文件：")) + esc((wdCfg0.path || "/agent-workshop-snapshot.json")) + '</p>';
  }
  /* 输入框与「保存」也必须在有中继时才渲染 —— 否则就是上面那条"能配不能用"的死 UI */
  if(wdRelay){
    wdHtml += '<div class="int-gh-row">'
      + '<input id="wdUrl" class="u-w-full" placeholder="' + esc(t("wd.urlPh", "https://dav.jianguoyun.com/dav")) + '" value="' + esc(wdCfg0 ? wdCfg0.url : "") + '">'
      + '<input id="wdUser" class="u-w-full" placeholder="' + esc(t("wd.userPh", "账号邮箱")) + '" value="' + esc(wdCfg0 ? wdCfg0.user : "") + '">'
      + '<input id="wdPass" class="u-w-full" type="password" placeholder="' + esc(t("wd.passPh", "应用密码")) + '">'
      + '<button type="button" class="addbtn sm" id="wdSave">' + esc(t("wd.save", "保存")) + '</button>';
    if(wdCfg0){
      wdHtml += '<button type="button" class="addbtn sm" id="wdProbe">' + esc(t("wd.probe", "测试连接")) + '</button>';
      wdHtml += '<button type="button" class="addbtn sm" id="wdClear">' + esc(t("wd.clear", "清除")) + '</button>';
      /* v3.7.88：接入快照主流程（上传/下载）—— 仅桌面 + 已配置时渲染 */
      wdHtml += '<button type="button" class="addbtn sm" id="wdUp">' + esc(t("wd.up", "上传快照")) + '</button>';
      wdHtml += '<button type="button" class="addbtn sm" id="wdDown">' + esc(t("wd.down", "用云端覆盖本机")) + '</button>';
    }
    wdHtml += '</div>';
  }
  wdHtml += '<div id="wdInfo" class="int-desc"></div></div>';
  panel.innerHTML = sanitizeHtml('<div class="int-list">' + rows.join("") + '</div>' + ghHtml + wdHtml);
  // 绑定连接/断开按钮
  // v3.1.1 修复：原实现直接以空 config 调 connectFn → 所有 connect 函数因缺凭据返回 null，
  // 却仍弹「已连接」假成功 toast；现改为先弹配置弹窗收集凭据（openIntegrationConfig），
  // connectFn 返回 provider 对象才视为成功。
  panel.querySelectorAll("[data-int-conn]").forEach(function(btn){
    btn.onclick = function(){
      const name = btn.getAttribute("data-int-conn");
      openIntegrationConfig(name);
    };
  });
  panel.querySelectorAll("[data-int-disc]").forEach(function(btn){
    btn.onclick = function(){
      const name = btn.getAttribute("data-int-disc");
      try{
        if(name === "calendar"){
          // calendarDisconnect(providerName) 需要具体日历类型；两个都断开（未注册的调用内部返回 false，无副作用）
          try{ calendarDisconnect(INTEGRATION_TYPES.GOOGLE_CALENDAR); calendarDisconnect(INTEGRATION_TYPES.OUTLOOK_CALENDAR); }catch(e){}
        }else{
          const fn = window[name + "Disconnect"];
          if(typeof fn === "function") fn();
          else{ try{ integrationRemoveProvider(name); }catch(e){} }
        }
        renderIntegrationPanel();
        toast(name + t("integration.disconnected", " 已断开"), "ok");
      }catch(e){ toast(t("integration.disconnectFail", "断开异常：{err}").replace("{err}", (e.message || e)), "warn"); }
    };
  });
  /* v3.7.70：推送消费点。
     刻意**不用** `window[name + "PushTasks"]` 那种拼接派发 —— 本仓的静态可达性普查
     （docs/product-scope.md §四）就是被拼接派发坑过，且文档记着「全仓 window[...] 派发点仅 3 处」。
     这里用显式字面量表，普查看得见，那个计数也不会被无声改掉。 */
  const PUSH_FNS = { notion: notionPushTasks, linear: linearPushTasks, jira: jiraPushTasks };
  /* v3.7.86 B4：GitHub 设备授权段事件（模块级暂存设备码，不落盘） */
  let _ghDeviceCode = "";   /* 注：let 声明在函数体内，供本组处理器共享 */
  const ghInfo = panel.querySelector("#ghDevInfo");
  const ghCidInput = panel.querySelector("#ghClientId");
  const ghSave = panel.querySelector("#ghSaveCid");
  const ghStart = panel.querySelector("#ghDevStart");
  const ghPoll = panel.querySelector("#ghDevPoll");
  const ghClear = panel.querySelector("#ghClear");
  if(ghSave && !ghSave._ghBound){
    ghSave._ghBound = true;
    ghSave.onclick = async function(){
      const cid = String(ghCidInput.value || "").trim();
      try{
        const cfg0 = getCfg() || {};
        cfg0.githubClientId = cid;
        await persistCfg(cfg0);
        toast(t("gh.cidSaved", "Client ID 已保存"), "ok");
        renderIntegrationPanel();
      }catch(e){ toast(t("gh.cidSaveFail", "保存失败"), "warn"); }
    };
  }
  if(ghStart && !ghStart._ghBound){
    ghStart._ghBound = true;
    ghStart.onclick = async function(){
      const r = await githubDeviceStart(String(ghCidInput.value || "").trim());
      if(!r.ok){ toast(t("gh.startFail", "申请设备码失败") + "（" + (r.error || "") + "）", "warn"); return; }
      _ghDeviceCode = r.deviceCode;
      const html2 = t("gh.userCode", "设备码") + ' <code>' + esc(r.userCode) + '</code> · '
        + '<a href="' + esc(r.verifyUrl) + '" target="_blank" rel="noopener">' + esc(t("gh.openVerify", "打开授权页")) + '</a> · '
        + esc(t("gh.thenCheck", "确认后点「检查授权结果」"));
      if(ghInfo) ghInfo.innerHTML = sanitizeHtml(html2);
    };
  }
  if(ghPoll && !ghPoll._ghBound){
    ghPoll._ghBound = true;
    ghPoll.onclick = async function(){
      if(!_ghDeviceCode){ toast(t("gh.noDeviceCode", "先点「开始授权」取得设备码"), "warn"); return; }
      const r = await githubDevicePoll(String(ghCidInput.value || "").trim(), _ghDeviceCode);
      if(r.ok && r.pending){ toast(t("gh.stillPending", "还没在 GitHub 上确认"), "info"); return; }
      if(r.ok && r.done){ toast(t("gh.authOk", "授权成功，token 已加密存储"), "ok"); renderIntegrationPanel(); return; }
      toast(t("gh.pollFail", "授权未完成") + "（" + (r.error || "") + "）", "warn");
    };
  }
  if(ghClear && !ghClear._ghBound){
    ghClear._ghBound = true;
    ghClear.onclick = async function(){
      if(!await dangerConfirm({ message: t("gh.clearConfirm", "清除本机保存的 GitHub token（下次同步需重新授权）？") })) return;
      /* v3.7.90：清除失败必须如实报，不得在凭据仍留在磁盘时提示「已清除」 */
      const okGh = githubTokenClear();
      toast(okGh ? t("gh.cleared", "已清除") : t("gh.clearFail", "清除失败：本地存储不可用，token 可能仍在本机"), okGh ? "ok" : "warn");
      renderIntegrationPanel();
    };
  }
  /* v3.7.87 C：WebDAV 段事件 */
  const wdInfo = panel.querySelector("#wdInfo");
  const wdUrl = panel.querySelector("#wdUrl");
  const wdUser = panel.querySelector("#wdUser");
  const wdPassIn = panel.querySelector("#wdPass");
  const wdSave = panel.querySelector("#wdSave");
  const wdProbe = panel.querySelector("#wdProbe");
  const wdClear = panel.querySelector("#wdClear");
  if(wdSave && !wdSave._wdBound){
    wdSave._wdBound = true;
    wdSave.onclick = async function(){
      const r = await webdavSaveCfg({ url: String(wdUrl.value || "").trim(), user: String(wdUser.value || "").trim(), pass: String(wdPassIn.value || "") });
      toast(r ? t("wd.saved", "已保存（应用密码加密存储）") : t("wd.saveFail", "保存失败"), r ? "ok" : "warn");
      if(r) renderIntegrationPanel();
    };
  }
  /* v3.7.88：上传/下载绑定 */
  const wdUp = panel.querySelector("#wdUp");
  const wdDown = panel.querySelector("#wdDown");
  if(wdUp && !wdUp._wdBound){ wdUp._wdBound = true; wdUp.onclick = async function(){ await webdavSyncUpload(); }; }
  if(wdDown && !wdDown._wdBound){ wdDown._wdBound = true; wdDown.onclick = async function(){ await webdavSyncDownload(false); }; }
  if(wdProbe && !wdProbe._wdBound){
    wdProbe._wdBound = true;
    wdProbe.onclick = async function(){
      const r = await webdavProbe();
      if(wdInfo) wdInfo.textContent = r.ok ? t("wd.probeOk", "连接成功（应用密码有效）") : (t("wd.probeFail", "连接失败") + "（" + (r.error || "") + "）");
    };
  }
  if(wdClear && !wdClear._wdBound){
    wdClear._wdBound = true;
    wdClear.onclick = async function(){
      if(!await dangerConfirm({ message: t("wd.clearConfirm", "清除本机保存的 WebDAV 配置与密码？云端文件不受影响。") })) return;
      /* v3.7.90：同 GitHub —— 清不干净时不得谎报「已清除」 */
      const okWd = webdavClearCfg();
      toast(okWd ? t("wd.cleared", "已清除") : t("wd.clearFail", "清除失败：本地存储不可用，密码可能仍在本机"), okWd ? "ok" : "warn");
      renderIntegrationPanel();
    };
  }
  const LABELS = {};
  providers.forEach(function(p){ LABELS[p.name] = p.label; });
  panel.querySelectorAll("[data-int-push]").forEach(function(btn){
    btn.onclick = async function(){
      const name = btn.getAttribute("data-int-push");
      const fn = PUSH_FNS[name];
      const label = LABELS[name] || name;
      if(typeof fn !== "function"){ toast(t("integration.pushUnsupported", "该集成暂不支持推送"), "warn"); return; }
      /* 推送范围＝未完成任务。**不做全量**：把历史已完成任务一次性灌进对方工作区是噪音，
         而且是不可逆的（对方那边只增不删）。 */
      const tasks = getTasks().filter(function(x){ return x && x.status !== "done"; });
      if(!tasks.length){ toast(t("integration.pushNoTasks", "没有未完成的任务可推送"), "warn"); return; }
      if(!await dangerConfirm({ message: t("integration.pushConfirm", "把 {n} 条未完成任务推送到 {name}？只推不拉，不会改动本地数据。")
        .replace("{n}", String(tasks.length)).replace("{name}", label) })) return;
      btn.disabled = true;
      const oldText = btn.textContent;
      btn.textContent = t("integration.pushing", "推送中…");
      let r = null;
      try{ r = await fn(tasks); }
      catch(e){ r = { ok: false, error: (e && e.message) || String(e) }; }
      btn.disabled = false;
      btn.textContent = oldText;
      if(r && r.ok){
        toast(t("integration.pushOk", "已推送到 {name}：新建 {c} 条、更新 {u} 条")
          .replace("{name}", label).replace("{c}", String(r.created)).replace("{u}", String(r.updated)), "ok");
      }else{
        /* 部分失败不得报成成功：失败条数与第一条原因都要说出来，明细进诊断面板 */
        const n = (r && r.failed && r.failed.length) || 0;
        const first = (r && r.failed && r.failed[0] && r.failed[0].error) || (r && r.error) || t("integration.pushUnknown", "未知原因");
        toast(t("integration.pushFail", "推送到 {name} 失败：{n} 条未成功（{why}）")
          .replace("{name}", label).replace("{n}", String(n || tasks.length)).replace("{why}", String(first).slice(0, 80)), "warn");
        try{ pushDiag("warn", name + " 推送失败", { where: "integration-push", failed: (r && r.failed) || [], error: (r && r.error) || "" }); }catch(e){}
      }
    };
  });
  // 渲染API Key列表
  const keyList = panel.querySelector("#intApiKeyList");
  if(keyList){
    let keys = [];
    try{ if(typeof openApiListApiKeys === "function") keys = openApiListApiKeys() || []; }catch(e){}
    keyList.innerHTML = sanitizeHtml(keys.length ? keys.map(function(k){
      return '<div class="int-key-row"><span class="int-key-name">' + esc(k.name || k.id) + '</span><span class="int-key-status ' + (k.revokedAt ? "int-off" : "int-on") + '">' + (k.revokedAt ? t("int.revoked","已吊销") : t("int.valid","有效")) + '</span><button type="button" class="addbtn xs int-revoke" data-revoke="' + esc(k.id) + t("p4.html.intRevokeBtn","\">吊销</button></div>");
    }).join("") : t("p4.html.intNoApiKey","<p class=\"hint\">暂无 API Key</p>"));
    keyList.querySelectorAll("[data-revoke]").forEach(function(btn){
      btn.onclick = async function(){
        const kid = btn.getAttribute("data-revoke");
        if(!await dangerConfirm({ message: t("int.confirmRevoke","确定吊销此 API Key？") })) return;
        try{ if(typeof openApiRevokeApiKey === "function") openApiRevokeApiKey(kid); }catch(e){}
        renderIntegrationPanel();
        toast(t("api.keyRevoked", "Key 已吊销"), "ok");
      };
    });
  }
  const newKeyBtn = panel.querySelector("#btnIntNewKey");
  if(newKeyBtn){
    newKeyBtn.onclick = async function(){
      /* R-33：原生 prompt → dangerPrompt。required:true 已保证非空，下面那句 !name 仍留着
         当兜底（万一将来放开空值，也不会把空名字的 Key 建出来）。 */
      const name = await dangerPrompt({ title: t("api.keyNamePrompt", "输入 Key 名称："), maxlength: 40 });
      if(!name) return;
      try{
        if(typeof openApiCreateApiKey === "function"){
          const k = openApiCreateApiKey(name, ["read","write"]);
          renderIntegrationPanel();
          toast(t("api.keyCreated", "Key 已创建：") + (k && k.id ? k.id.slice(0,8) + "…" : ""), "ok");
        }
      }catch(e){ toast(t("integration.createFail", "创建失败：{err}").replace("{err}", (e.message || e)), "warn"); }
    };
  }
}

/* v3.6.5：OpenAPI Key 面板渲染（AI 页·大模型）。
   Key 管理从集成中心迁入 AI 页（Key 属 AI 机制凭据），由 _switchAiTab("ai-llm") 与
   renderIntegrationPanel 双入口触发，保证两处数据始终同步。 */
function renderOpenApiKeyPanel(){
  const keyList = document.querySelector("#aiApiKeyList");
  if(keyList){
    let keys = [];
    try{ if(typeof openApiListApiKeys === "function") keys = openApiListApiKeys() || []; }catch(e){}
    keyList.innerHTML = sanitizeHtml(keys.length ? keys.map(function(k){
      return '<div class="int-key-row"><span class="int-key-name">' + esc(k.name || k.id) + '</span><span class="int-key-status ' + (k.revokedAt ? "int-off" : "int-on") + '">' + (k.revokedAt ? t("int.revoked","已吊销") : t("int.valid","有效")) + '</span><button type="button" class="addbtn xs int-revoke" data-revoke="' + esc(k.id) + t("p4.html.intRevokeBtn","\">吊销</button></div>");
    }).join("") : t("p4.html.intNoApiKey","<p class=\"hint\">暂无 API Key</p>"));
    keyList.querySelectorAll("[data-revoke]").forEach(function(btn){
      btn.onclick = async function(){
        const kid = btn.getAttribute("data-revoke");
        if(!await dangerConfirm({ message: t("int.confirmRevoke","确定吊销此 API Key？") })) return;
        try{ if(typeof openApiRevokeApiKey === "function") openApiRevokeApiKey(kid); }catch(e){}
        renderOpenApiKeyPanel();
        toast(t("api.keyRevoked", "Key 已吊销"), "ok");
      };
    });
  }
  const newKeyBtn = document.querySelector("#btnAiNewKey");
  if(newKeyBtn && !newKeyBtn._bound){
    newKeyBtn._bound = true;
    newKeyBtn.onclick = async function(){
      /* R-33：同上（原生 prompt → dangerPrompt） */
      const name = await dangerPrompt({ title: t("api.keyNamePrompt", "输入 Key 名称："), maxlength: 40 });
      if(!name) return;
      try{
        if(typeof openApiCreateApiKey === "function"){
          const k = openApiCreateApiKey(name, ["read","write"]);
          renderOpenApiKeyPanel();
          toast(t("api.keyCreated", "Key 已创建：") + (k && k.id ? k.id.slice(0,8) + "…" : ""), "ok");
        }
      }catch(e){ toast(t("integration.createFail", "创建失败：{err}").replace("{err}", (e.message || e)), "warn"); }
    };
  }
}

/* ---------- v3.1.1：集成连接配置弹窗 ----------
 * 修复：连接按钮原以空 config 直调 connectFn，所有 connect 函数因缺凭据返回 null 却弹假成功。
 * 现按 provider 收集凭据字段（字段需求逐一对照各 connect 函数源码），凭据齐备才调用 connectFn；
 * connectFn 返回 provider 对象才视为连接成功，_verified 标记如实反馈验证结果。
 * 注意：calendarConnect/calendarDisconnect 签名为 (providerName, config)，注册名是
 * google_calendar/outlook_calendar 而非面板的 "calendar"，此处单独适配。 */
const INTEGRATION_LABELS = { notion:"Notion", linear:"Linear", jira:"Jira", slack:"Slack", feishu:t("int.feishuLabel","飞书"), dingtalk:t("int.dingtalkLabel","钉钉"), calendar:t("int.calendarLabel","日历") };
const INTEGRATION_CONFIG_FIELDS = {
  notion:   [{ k:"token", label:"Internal Integration Token", ph:"secret_…", required:true, secret:true },
             { k:"databaseId", label:t("int.notionDbId","任务数据库 ID"), ph:t("int.notionDbIdPh","可选，用于任务同步") },
             { k:"notesDatabaseId", label:t("int.notionNotesDbId","笔记数据库 ID"), ph:t("int.notionNotesDbIdPh","可选，用于笔记同步") }],
  linear:   [{ k:"token", label:"API Key", ph:"lin_api_…", required:true, secret:true },
             { k:"teamId", label:"Team ID", ph:t("int.linearTeamIdPh","可选，用于 issue 同步") }],
  /* v3.7.94：补上 **email** 字段。Atlassian Cloud 的凭据是 `Basic base64(email:apiToken)`，
     缺了 email 就没有任何正确形态可填（此前占位符还写着 "Bearer token"，等于把用户往错方向引）；
     Jira Server/DC 的 PAT 才走 Bearer，那种站点留空即可 —— 有没有 email 就是这两种形态的分界。 */
  jira:     [{ k:"domain", label:t("int.jiraDomain","站点域名"), ph:"your-domain.atlassian.net", required:true },
             { k:"email", label:t("int.jiraEmail","账号邮箱（Atlassian Cloud 必填；Server/DC 留空）"), ph:"you@example.com", required:false },
             { k:"token", label:t("int.jiraToken","API Token"), ph:t("int.jiraTokenPh","Cloud 配邮箱走 Basic；Server/DC 的 PAT 单独走 Bearer"), required:true, secret:true },
             { k:"projectKey", label:t("int.jiraProjectKey","项目 Key（推送任务用，如 PROJ）"), ph:"PROJ" }],
  /* v3.7.69：Slack 改成「群机器人 Incoming Webhook」—— URL 本身即凭据、无加签；
     hooks.slack.com 不回 CORS 头（实测），仅桌面版可发。填了**不会保存**（会话内存）。 */
  slack:    [{ k:"url", label:t("int.slackHook","Incoming Webhook 地址"), ph:"https://hooks.slack.com/services/…", required:true, secret:true }],
  /* v3.7.66：飞书 / 钉钉改成「群自定义机器人 webhook」—— 旧的 App ID/Secret + chatId
     那套要企业自建应用管理员权限，个人配不通（且那 6 个发送函数应用内零调用方）。
     ⚠️ 这两项填了**不会保存**：凭据只活在本次会话内存里，刷新即失效（用户 2026-09-29 定）。 */
  feishu:   [{ k:"url", label:t("int.feishuHook","群机器人 Webhook 地址"), ph:"https://open.feishu.cn/open-apis/bot/v2/hook/…", required:true, secret:true },
             { k:"secret", label:t("int.signSecret","加签密钥（机器人未开加签就留空）"), required:false, secret:true }],
  dingtalk: [{ k:"url", label:t("int.dingHook","群机器人 Webhook 地址"), ph:"https://oapi.dingtalk.com/robot/send?access_token=…", required:true, secret:true },
             { k:"secret", label:t("int.signSecret","加签密钥（机器人未开加签就留空）"), required:false, secret:true }],
  calendar: [{ k:"_calType", label:t("int.calService","日历服务"), type:"select", required:true,
               options:[["google_calendar",t("int.googleCal","Google 日历")],["outlook_calendar",t("int.outlookCal","Outlook 日历")]] },
             { k:"clientId", label:"OAuth Client ID", ph:t("int.clientIdPh","服务商控制台注册应用的 Client ID"), required:false },
             { k:"token", label:"OAuth Access Token", ph:t("int.oauthHint","粘贴 Access Token（本构建若含本地回调服务，会出现「OAuth 授权」按钮自动获取）"), required:true, secret:true }]
};
/* ---------- v3.1.1：OAuth 授权接线（Electron 形态） ----------
 * ⚠️ v3.7.54 核对更正：**后端目前不存在**。本注释原先写"后端（electron/main.js B3）：oauth-begin
 * 接收 {…}，PKCE S256 + 一次性 state（TTL 10min）；回调后经 oauth-status 通知渲染层"，
 * 但实测 electron/main.js 全文 0 处 oauth / createServer / 8124，electron/preload.js 也只暴露
 * 6 个 API、不含 oauthBegin/onOauthStatus —— 那段描述的是**设计意图**而非已交付能力。
 * 因此现在按"能力缺失即隐藏"处理（同 README 里本机同步入口的做法）：
 * 桥不存在时不渲染「OAuth 授权」按钮，也不在帮助里承诺支持。
 * 补后端的步骤（保留设计，勿重编）：主进程起 http://127.0.0.1:8124/oauth/callback 一次性 state
 * 服务、PKCE S256、经 "oauth-status" 事件回抛渲染层，并在 preload 暴露 oauthBegin。
 * 日历 OAuth 端点为服务商公共标准端点：
 *   Google  authorize https://accounts.google.com/o/oauth2/v2/auth
 *           token    https://oauth2.googleapis.com/token（支持 PKCE，公共客户端无需 secret）
 *   Outlook authorize https://login.microsoftonline.com/common/oauth2/v2.0/authorize
 *           token    https://login.microsoftonline.com/common/oauth2/v2.0/token（支持 PKCE）
 * redirect_uri 固定为 http://127.0.0.1:8124/oauth/callback（主进程），注册应用时需填此项。 */
const CALENDAR_OAUTH_ENDPOINTS = {
  google_calendar: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scope: "https://www.googleapis.com/auth/calendar",
    usePkce: true
  },
  outlook_calendar: {
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "https://graph.microsoft.com/Calendars.ReadWrite",
    usePkce: true
  }
};
/* OAuth 桥是否真的可用：必须探 preload 暴露的函数本身，不能只看 window.electronAPI 存在 ——
   Electron 形态下 electronAPI 存在但没有 oauthBegin，原先的文案却对用户说
   「仅 Electron 桌面版支持」，在桌面版里反而是假话。 */
function integrationOAuthAvailable(){
  const api = window.electronAPI;
  return !!(api && typeof api.oauthBegin === "function");
}
async function integrationOAuthBegin(providerKey, cfg, opts){
  /* @returns {Promise<{ok:boolean, error?:string, provider?:string, token?:string}>}
   * 发起 OAuth → 等待 oauth-status 事件（成功含 access_token）→ 返回供 connect 使用。
   * 事件超时按 opts.timeout 覆写（测试注入用）；默认 60s（用户可能迟迟未在浏览器完成授权）。 */
  const timeoutMs = (opts && typeof opts.timeout === "number" && opts.timeout >= 0) ? opts.timeout : 60000;
  const ep = CALENDAR_OAUTH_ENDPOINTS[providerKey];
  const clientId = cfg && cfg.clientId;
  if(!ep) return { ok:false, error:t("int.errUnsupportedProvider","不支持的 OAuth provider：") + providerKey };
  if(!clientId) return { ok:false, error:t("int.errMissingClientId","缺少 OAuth Client ID（需先在服务商控制台注册应用）") };
  if(!integrationOAuthAvailable()){
    return { ok:false, error:t("int.errOAuthBridgeMissing","当前构建未包含本地授权回调服务（需 Electron 主进程实现 oauth-begin + 127.0.0.1:8124 回调），请改用手动粘贴 Access Token") };
  }
  let begin;
  const api = window.electronAPI;   /* integrationOAuthAvailable() 已保证它与 oauthBegin 都在 */
  try{
    begin = await api.oauthBegin({
      provider: providerKey,
      authorizeUrl: ep.authorizeUrl,
      tokenUrl: ep.tokenUrl,
      clientId: clientId,
      scope: ep.scope,
      usePkce: !!ep.usePkce
    });
  }catch(e){
    return { ok:false, error:t("int.errOauthBegin","发起授权失败：") + ((e && e.message) || e) };
  }
  if(!begin || !begin.ok) return { ok:false, error:(begin && begin.error) || t("int.errOauthBeginGeneric","发起授权失败") };
  // shell 不可用（或用户需手动）时的兜底：自己开窗口
  if(!begin.opened && begin.url){ try{ window.open(begin.url, "_blank", "noopener"); }catch(_e){} }
  if(!begin.opened && !begin.url) return { ok:false, error:t("int.errCannotOpenAuth","无法打开授权页（既无系统浏览器也无 window.open）") };
  return new Promise(function(resolve){
    let settled = false;
    const finish = function(r){ if(settled) return; settled = true;
      try{ api.offOauthStatus(onStatus); }catch(_e){}
      clearTimeout(timer); resolve(r); };
    const onStatus = function(d){
      if(!d || d.provider !== providerKey) return;
      if(d.ok && d.token && d.token.accessToken) finish({ ok:true, provider:providerKey, token:d.token.accessToken });
      else finish({ ok:false, error:(d.error || t("int.errOauthIncomplete","授权未完成")) , provider:providerKey });
    };
    const timer = setTimeout(function(){ finish({ ok:false, error:t("int.errOauthTimeout","授权超时（") + Math.round(timeoutMs/1000) + t("int.errOauthTimeoutSuffix"," 秒内未完成），请重试") }); }, timeoutMs);
    try{ api.onOauthStatus(onStatus); }catch(e){ finish({ ok:false, error:t("int.errOauthListen","监听授权状态失败：") + ((e && e.message) || e) }); }
  });
}
function openIntegrationConfig(name){
  const fields = INTEGRATION_CONFIG_FIELDS[name];
  const label = INTEGRATION_LABELS[name] || name;
  if(!fields){ toast(t("int.noConfig","该集成暂无可用配置"), "warn"); return; }
  const old = $("#intCfgOverlay"); if(old) old.remove(); // 防重复挂载
  const inputsHtml = fields.map(function(f){
    if(f.type === "select"){
      return '<label class="u-block u-fs-xs u-m-2h-0-1">' + esc(f.label) + '</label>'
        + '<select id="intcfg_' + f.k + '" class="u-w-full">'
        + f.options.map(function(o){ return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join("") + '</select>';
    }
    return '<label class="u-block u-fs-xs u-m-2h-0-1">' + esc(f.label) + (f.required ? " *" : "") + '</label>'
      + '<input id="intcfg_' + f.k + '" type="' + (f.secret ? "password" : "text") + '" placeholder="' + esc(f.ph || "") + '" class="u-w-full">';
  }).join("");
  const ov = document.createElement("div");
  ov.className = "overlay";
  ov.id = "intCfgOverlay";
  ov.innerHTML = sanitizeHtml(t("p4.html.intCfgDialog",'<div class="cmd u-max-w-480 u-p-5" role="dialog" aria-modal="true" aria-label="连接 ') + esc(label) + '">'
    + t("p4.html.intCfgTitle",'<h3 class="u-m-0-0-1 u-fs-md">连接 ') + esc(label) + '</h3>'
    /* v3.7.66：飞书 / 钉钉的凭据**不落盘**，所以不能再用那句"随应用数据加密持久化"——
       那是别的 provider 的口径，用在这里就是一句假话。按通道分开给。 */
    + (name === "feishu" || name === "dingtalk" || name === "slack"
        ? t("p4.html.intEphemeralHint",'<p class="sub u-m-0-0-2 u-text-warn">⚠ 只保存在本次会话内存里：不写入本地存储、不进备份与云同步，<b>刷新或关闭页面即失效</b>，需要重新粘贴。</p>')
        : t("p4.html.intCredentialHint",'<p class="sub u-m-0-0-2">凭据仅存储于本机（随应用数据加密持久化），不上传任何服务器</p>'))
    + inputsHtml
    /* 「OAuth 授权」按钮只在桥真在的时候出现 —— 原先无条件渲染，用户点了才拿到一句
       "不支持"，属"stub + 活 UI = 虚假功能"（同本机同步入口 v3.7.52 的处理）。 */
    + (name === "calendar" && integrationOAuthAvailable()
      ? t("p4.html.intOAuthHint",'<p class="sub u-fs-2xs u-m-2-0-0">填好 Client ID 后点「OAuth 授权」可自动获取 Token（仅 Electron 版，回调地址 <code>http://127.0.0.1:8124/oauth/callback</code> 需在服务商控制台登记）</p>')
        + t("p4.html.intOAuthBtn",'<button type="button" class="addbtn sm u-mt-2" id="btnIntCfgOAuth" data-sc="accent">OAuth 授权</button>')
      : "")
    + '<div class="u-flex u-mt-4 u-gap-2 u-jc-end">'
    + t("p4.html.intGoBtn",'<button type="button" class="addbtn sm btn-primary" id="btnIntCfgGo">连接</button>')
    + t("p4.html.intCancelBtn",'<button type="button" class="addbtn sm" id="btnIntCfgCancel" data-sc="muted">取消</button></div></div>'));
  document.body.appendChild(ov);
  /* v3.7.66 真机实测修掉的既有缺陷：`.cmd` 基类是 display:none，靠自身 `.show` 才显示；
     而这里只给外层 .overlay 加了 show → 弹窗面板一直是不渲染的（点「连接」后什么都没出现）。
     之所以长期没被发现：单测跑在 jsdom（不应用样式表）、e2e 没覆盖这个弹窗，
     而 v3.7.60 那轮我用 element.value= / .click() 直接驱动，隐藏元素照样能点。
     ⚠️ 必须同步加，不能塞进下面那个 rAF —— rAF 在无合成帧的环境里根本不触发
     （headless Chromium 实测：不强制出帧时回调永不执行，弹窗就永远不出现）。 */
  const _cmdEl = ov.querySelector(".cmd");
  if(_cmdEl) _cmdEl.classList.add("show");
  requestAnimationFrame(function(){ ov.classList.add("show"); });
  const close = function(){ ov.classList.remove("show"); setTimeout(function(){ ov.remove(); }, 160); };
  ov.onclick = function(e){ if(e.target === ov) close(); };
  const cancelBtn = $("#btnIntCfgCancel"); if(cancelBtn) cancelBtn.onclick = close;
  // v3.1.1：日历 OAuth 授权路径——经主进程轻后端拿 access_token，回填 token 输入框后走统一 connect 验证
  const oauthBtn = $("#btnIntCfgOAuth");
  if(oauthBtn) oauthBtn.onclick = async function(){
    const calTypeEl = $("#intcfg__calType");
    const clientIdEl = $("#intcfg_clientId");
    const tokenEl = $("#intcfg_token");
    const calType = calTypeEl ? String(calTypeEl.value || "") : "";
    const clientId = clientIdEl ? String(clientIdEl.value || "").trim() : "";
    if(!calType){ toast(t("int.selectCalendarFirst","请先选择日历服务"), "warn"); return; }
    if(!clientId){ toast(t("int.fillClientIdFirst","请先填写 OAuth Client ID"), "warn"); if(clientIdEl) clientIdEl.focus(); return; }
    const r = await withLoading(oauthBtn, integrationOAuthBegin(calType, { clientId: clientId }));
    if(!r.ok){ toast("OAuth：" + r.error, "warn"); return; }
    if(tokenEl) tokenEl.value = r.token;
    toast(t("int.oauthSuccess","授权成功，Token 已回填（有效期内免重复授权）"), "ok");
    // 自动触发统一连接流程（token 已就位，connect 内部会向服务商验证）
    const go = $("#btnIntCfgGo");
    if(go && !go.disabled) go.onclick();
  };
  const goBtn = $("#btnIntCfgGo");
  if(goBtn) goBtn.onclick = async function(){
    const cfg = {};
    for(const f of fields){
      const el = $("#intcfg_" + f.k);
      const v = el ? String(el.value || "").trim() : "";
      if(f.required && !v){ toast(t("int.fillFieldPrefix","请填写 ")+f.label, "warn"); if(el) el.focus(); return; }
      if(v) cfg[f.k] = v;
    }
    let prov = null;
    try{
      const connectPromise = (name === "calendar")
        ? (function(){ const calType = cfg._calType; delete cfg._calType; return calendarConnect(calType, cfg); })()
        : (function(){ const fn = window[name + "Connect"]; return (typeof fn === "function") ? fn(cfg) : Promise.resolve(null); })();
      prov = await withLoading(goBtn, connectPromise);
    }catch(e){
      toast(t("int.connectErrorPrefix","连接异常：") + (e && e.message ? e.message : e), "warn");
      return;
    }
    if(prov){
      close();
      renderIntegrationPanel();
      const verified = !!(prov.config && prov.config._verified);
      toast(label + t("int.connectedSuffix"," 已连接") + (verified ? t("int.verifiedOk","（凭据验证通过）") : t("int.verifiedFail","（未能验证凭据，请检查配置）")), verified ? "ok" : "warn");
    }else{
      toast(t("int.connectFail","连接失败：凭据缺失或不符合要求"), "warn");
    }
  };

}
$$("#drawer .set-nav-btn[data-set-tab]").forEach(function(b){
  b.onclick = function(){ _switchSetTab(b.getAttribute("data-set-tab")); };
});
/* 默认激活第一个分区（场景） */
(function(){
  const first = document.querySelector("#drawer .set-nav-btn[data-set-tab]");
  if(first) _switchSetTab(first.getAttribute("data-set-tab"));
})();

function _switchAiTab(tabId){
  $$("#drawer .set-nav-btn[data-ai-tab]").forEach(function(b){
    b.classList.toggle("active", b.getAttribute("data-ai-tab") === tabId);
  });
  $$("#drawer .ai-section").forEach(function(s){
    s.classList.toggle("ai-tab-active", s.getAttribute("data-ai-tab") === tabId);
  });
  const d = $("#drawer"); if(d) d.scrollTop = 0;
  /* v3.6.5：OpenAPI Key 管理已从集成中心迁入本页 —— 切到大模型 tab 时渲染 Key 列表 */
  if(tabId === "ai-llm" && typeof renderOpenApiKeyPanel === "function") renderOpenApiKeyPanel();
}
$$("#drawer .set-nav-btn[data-ai-tab]").forEach(function(b){
  b.onclick = function(){ _switchAiTab(b.getAttribute("data-ai-tab")); };
});

/* ================= v3.6.5 编程场景 · 轻量 IDE 工具集 =================
   四个高频开发场景工具（JSON/时间戳/编解码/UUID），复用 TOOL_APPS 的 render/bind
   （单一实现，两处入口：工具箱「编程」分类 + 编程场景 tab），避免双份实现漂移。 */
(function(){
  const wrap = function(toolId){
    const render = function(){
      const a = TOOL_APPS[toolId]; if(!a) return '<div class="card"><div class="empty">'+t("tool.notFound","未找到工具")+'</div></div>';
      return '<div class="card tool-app-card"><h2>' + a.icon + ' ' + esc(a.name) + '</h2>' + a.render() + '</div>';
    };
    const bind = function(){ const a = TOOL_APPS[toolId]; if(a && typeof a.bind === "function"){ try{ a.bind(); }catch(e){} } };
    return { render: render, bind: bind };
  };
  [["json","cod-json"],["time","cod-time"],["codec","cod-codec"],["uuid","cod-uuid"]].forEach(function(p){
    const w = wrap(p[1]);
    SCENE_FEATURE_RENDER.code = SCENE_FEATURE_RENDER.code || {};
    SCENE_FEATURE_RENDER.code[p[0]] = w.render;
    SCENE_FEATURE_BIND.code = SCENE_FEATURE_BIND.code || {};
    SCENE_FEATURE_BIND.code[p[0]] = w.bind;
  });
})();
const AI_BUILTIN_SKILLS = [
  {name:"create_task", desc:t("ai.skillCreateTask","创建任务"), enabled:true},
  {name:"complete_task", desc:t("ai.skillCompleteTask","完成任务"), enabled:true},
  {name:"search", desc:t("tool.webSearch.search", "搜索"), enabled:true},
  {name:"export", desc:t("ai.skillExport","导出"), enabled:true},
  {name:"review", desc:t("ai.skillReview","复习"), enabled:true},
  {name:"stats", desc:t("ai.skillStats","统计"), enabled:true}
];
function renderAiSkillsBuiltin(){
  const box = $("#aiSkillsBuiltin"); if(!box) return;
  const saved = getAiConfig("skills");
  const skills = saved && Array.isArray(saved.builtin) ? saved.builtin : AI_BUILTIN_SKILLS;
  box.innerHTML = "";
  skills.forEach(function(s, i){
    const row = document.createElement("div");
    row.className = "set-switch";
    /* v3.7.59 安全修正：s.name / s.desc 原样拼进 innerHTML —— name 还落在 aria-label="…" 属性里，
       一个含引号的技能名即可截断属性并注入事件。数据源是 wb_agent_ai_cfg 的 skills.builtin，
       **导入 JSON 备份 / 云同步快照都能写入任意值**，故按不可信输入处理。
       同批核查：renderAiMcpList / renderAiWorkflowList 早已用 esc()，只有本函数与会话历史漏了。
       这里刻意把 esc() 内联（而非先赋给中间变量）——这样构建期门禁 scripts/lint-xss.mjs
       能直接看出该行已消毒，不必走豁免。 */
    row.innerHTML = '<input type="checkbox" id="aiSkill_'+i+'"'+(s.enabled?" checked":"")+' aria-label="'+esc(s.name || "")+'">'+
      "<div><div class=\"sw-label\">"+esc(s.name || "")+"</div><div class=\"sw-sub\">"+esc(s.desc || "")+"</div></div>";
    box.appendChild(row);
  });
}
/* 浏览器版连本机/私网 MCP 会被 CORS 与 Local Network Access 权限双重拦（3.7.141 线上实测），
   这不是配置错、也不是服务没起 —— 设置页要直接把「用桌面版」这条路摆出来，别让人反复试。
   链接是仓库的 releases 页（与顶栏「下载」同源），固定常量、不接受用户输入。 */
const MCP_DESKTOP_URL = "https://github.com/Levango7/Interaction/releases/latest";
function renderAiMcpList(){
  const box = $("#aiMcpList"); if(!box) return;
  const saved = getAiConfig("mcp");
  const servers = saved && Array.isArray(saved.servers) ? saved.servers : [];
  box.innerHTML = "";
  if(servers.length === 0){
    const empty = document.createElement("p");
    empty.className = "set-tip";
    empty.textContent = t("ai.noMcpServer","暂无 MCP 服务器，点击「添加服务器」新建。");
    box.appendChild(empty);
    return;
  }
  const localOnes = servers.filter(function(s){ return s && s.enabled && (typeof mcpIsLocalUrl === "function") && mcpIsLocalUrl(s.url); });
  if(localOnes.length && !(typeof isElectron === "function" && isElectron())){
    const tip = document.createElement("div");
    tip.className = "set-tip";
    tip.setAttribute("data-mcp-local-hint", "1");
    tip.innerHTML = esc(t("mcp.localHint", "检测到本机/私网地址：浏览器版会被 CORS 与「本地网络访问」权限拦下（不是配置错）。用桌面版即可直连；或把这台服务放到公网 https。")) +
      ' <a href="' + MCP_DESKTOP_URL + '" target="_blank" rel="noopener">' + esc(t("mcp.getDesktop", "下载桌面版")) + "</a>";
    box.appendChild(tip);
  }
  servers.forEach(function(srv, i){
    const name = String((srv && srv.name) || "").trim();
    const rt = name ? mcpRuntimeInfo(name) : { tools: [], at: 0, err: "" };
    const sec = (typeof mcpSecretState === "function") ? mcpSecretState(name) : { set: false, header: "" };
    const allow = (srv && Array.isArray(srv.allow)) ? srv.allow : [];
    let status = t("mcp.saveFirst", "先保存配置，再刷新工具");
    if(name){
      if(rt.err) status = t("mcp.connectFailPrefix", "连接失败：") + rt.err;
      else if(rt.tools.length) status = t("mcp.toolsCount", "已发现 {n} 个工具").replace("{n}", String(rt.tools.length));
      else if(rt.at) status = t("mcp.noTools", "连上了，但这台服务器没有提供工具");
    }
    const toolsHtml = rt.tools.length ? (
      '<div class="set-tip">' + esc(t("mcp.selectHint", "勾选要开放给 AI 的工具（默认全不选）")) + '</div>' +
      rt.tools.map(function(tl){
        const checked = allow.indexOf(tl.name) >= 0 ? " checked" : "";
        const tag = tl.readOnly ? t("mcp.readOnlyTag", "只读") : t("mcp.needConfirmTag", "每次调用需你确认");
        return '<label class="u-flex u-gap-1 u-mt-1"><input type="checkbox" data-mcp-tool="' + i + '|' + esc(tl.name) + '"' + checked + '>' +
          '<span>' + esc(tl.name) + '</span><span class="set-tip">' + esc(tl.description || "") + '</span><span class="set-tip">[' + esc(tag) + ']</span></label>';
      }).join("")
    ) : "";
    const row = document.createElement("div");
    row.className = "set-field";
    row.setAttribute("data-mcp-row", String(i));
    row.innerHTML = "<label for=\"aiMcpName_"+i+"\">"+t("ai.serverPrefix","服务器 ")+(i+1)+"</label>"+
      "<div class=\"ctl\"><div class=\"btn-row\">"+
      "<input id=\"aiMcpName_"+i+"\" placeholder=\""+t("common.name","名称")+"\" value=\""+esc(srv.name||"")+"\" class=\"u-flex-1 u-min-w-80\">"+
      "<input id=\"aiMcpUrl_"+i+"\" placeholder=\"https://...\" value=\""+esc(srv.url||"")+"\" class=\"u-flex-2 u-min-w-120\">"+
      "<input type=\"checkbox\" id=\"aiMcpEn_"+i+"\""+(srv.enabled?" checked":"")+" aria-label=\""+t("common.enable","启用")+"\">"+
      "<button type=\"button\" class=\"addbtn sm u-nowrap\" data-mcp-del=\""+i+"\" data-sc=\"danger-muted\">"+t("common.delete","删除")+"</button>"+
      "</div>"+
      "<div class=\"btn-row u-mt-1\">"+
      "<button type=\"button\" class=\"addbtn sm u-nowrap\" data-mcp-refresh=\""+i+"\" data-sc=\"accent\">"+esc(t("mcp.refresh","连接并刷新"))+"</button>"+
      "<span class=\"set-tip\" data-mcp-status=\""+i+"\">"+esc(status)+"</span>"+
      "</div>"+
      /* 2026-10-24：私有端点认证 —— 只持久化"哪种认证 + 头名"，密钥值只在会话内存（不回填、不落盘） */
      "<div class=\"btn-row u-mt-1\">"+
      "<select data-mcp-auth-type=\""+i+"\" aria-label=\""+esc(t("mcp.authType","认证方式"))+"\">"+
      "<option value=\"none\""+((srv.authType||"none")==="none"?" selected":"")+">"+esc(t("mcp.authNone","无认证"))+"</option>"+
      "<option value=\"bearer\""+(srv.authType==="bearer"?" selected":"")+">Bearer Token</option>"+
      "<option value=\"header\""+(srv.authType==="header"?" selected":"")+">"+esc(t("mcp.authHeaderMode","自定义头"))+"</option>"+
      "</select>"+
      (srv.authType==="header" ? "<input data-mcp-auth-header=\""+i+"\" placeholder=\"X-Api-Key\" value=\""+esc(srv.authHeader||"")+"\" class=\"u-min-w-120\">" : "")+
      (srv.authType && srv.authType!=="none" ? "<input type=\"password\" data-mcp-auth-secret=\""+i+"\" placeholder=\""+esc(sec.set ? t("mcp.authSetPh","已设置（不显示；重填即覆盖）") : t("mcp.authPh","粘贴密钥（只存会话内存）"))+"\" class=\"u-flex-1\" autocomplete=\"off\">" : "")+
      "</div>"+
      (srv.authType && srv.authType!=="none" ? "<div class=\"set-tip\">"+esc(t("mcp.authHint","⚠ 密钥只保存在本次会话内存：不写入本地存储、不进备份与云同步，刷新或关闭页面即失效。"))+"</div>" : "")+
      toolsHtml+
      "</div>";
    box.appendChild(row);
  });
  $$("[data-mcp-del]").forEach(function(btn){
    btn.onclick = function(){
      const idx = parseInt(btn.getAttribute("data-mcp-del"), 10);
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      list.splice(idx, 1);
      saved2.servers = list;
      saveAiConfig("mcp", saved2);
      renderAiMcpList();
    };
  });
  /* 2026-10-23：连接并刷新 —— 先把当前输入落盘（名称/URL 可能刚改过），再发现远端工具 */
  $$("[data-mcp-refresh]").forEach(function(btn){
    btn.onclick = async function(){
      const idx = parseInt(btn.getAttribute("data-mcp-refresh"), 10);
      persistAiMcpRows();
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      const srv = list[idx];
      if(!srv || !String(srv.name||"").trim()){ toast(t("mcp.saveFirst","先保存配置，再刷新工具")); return; }
      const st = document.querySelector('[data-mcp-status="' + idx + '"]');
      btn.disabled = true;
      if(st) st.textContent = t("mcp.refreshing","连接中…");
      const r = await mcpRefreshServer(String(srv.name).trim());
      btn.disabled = false;
      if(!r.ok) toast(t("mcp.connectFailPrefix","连接失败：") + r.err);
      renderAiMcpList();
    };
  });
  /* 2026-10-23：勾选即时落盘（allow 列表），勾上才注入 schema */
  /* 2026-10-24：认证方式/头名只落配置；密钥值走 mcpSetSecret（会话内存），**绝不写进配置** */
  $$("[data-mcp-auth-type]").forEach(function(sel){
    sel.onchange = function(){
      const idx = parseInt(sel.getAttribute("data-mcp-auth-type"), 10);
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      if(!list[idx]) return;
      list[idx].authType = ["none","bearer","header"].indexOf(sel.value) >= 0 ? sel.value : "none";
      saveAiConfig("mcp", saved2);
      const nm = String(list[idx].name || "").trim();
      if(nm) mcpSetSecret(nm, "");   /* 改认证方式即作废旧值，避免用错头 */
      renderAiMcpList();
    };
  });
  $$("[data-mcp-auth-header]").forEach(function(inp){
    inp.onchange = function(){
      const idx = parseInt(inp.getAttribute("data-mcp-auth-header"), 10);
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      if(!list[idx]) return;
      list[idx].authHeader = String(inp.value || "").trim();
      saveAiConfig("mcp", saved2);
      const nm = String(list[idx].name || "").trim();
      const st = mcpSetSecret(nm, "");  /* 头名变了，旧密钥作废 */
      renderAiMcpList();
      void st;
    };
  });
  $$("[data-mcp-auth-secret]").forEach(function(inp){
    inp.onchange = function(){
      const idx = parseInt(inp.getAttribute("data-mcp-auth-secret"), 10);
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      if(!list[idx]) return;
      const nm = String(list[idx].name || "").trim();
      if(!nm){ toast(t("mcp.saveFirst", "先保存配置，再刷新工具")); return; }
      const ok = mcpSetSecret(nm, inp.value || "");
      inp.value = "";   /* 值不回显、不留在 DOM */
      toast(ok ? t("mcp.authSaved", "密钥已存进本次会话内存") : t("mcp.authNeedHeader", "先填一个合法的头名（或改用 Bearer）"));
      renderAiMcpList();
    };
  });
  $$("[data-mcp-tool]").forEach(function(cb){
    cb.onchange = function(){
      const raw = cb.getAttribute("data-mcp-tool") || "";
      const bar = raw.indexOf("|");
      if(bar < 0) return;
      const idx = parseInt(raw.slice(0, bar), 10);
      const tool = raw.slice(bar + 1);
      const saved2 = getAiConfig("mcp") || {};
      const list = Array.isArray(saved2.servers) ? saved2.servers : [];
      const srv = list[idx];
      if(!srv) return;
      const allow = Array.isArray(srv.allow) ? srv.allow.slice() : [];
      const at = allow.indexOf(tool);
      if(cb.checked && at < 0) allow.push(tool);
      if(!cb.checked && at >= 0) allow.splice(at, 1);
      srv.allow = allow;
      saveAiConfig("mcp", saved2);
    };
  });
}
/** 把设置页当前输入落盘（名称/URL/启用 + 保留已勾选的 allow，按名称继承） */
function persistAiMcpRows(){
  const box = $("#aiMcpList");
  if(!box) return false;
  const prev = (getAiConfig("mcp") || {}).servers || [];
  const byName = {};
  (Array.isArray(prev) ? prev : []).forEach(function(s){ if(s && s.name) byName[String(s.name).trim()] = s.allow || []; });
  const servers = [];
  box.querySelectorAll("[data-mcp-row]").forEach(function(row, i){
    const nameInp = row.querySelector("#aiMcpName_"+i);
    const urlInp = row.querySelector("#aiMcpUrl_"+i);
    const enInp = row.querySelector("#aiMcpEn_"+i);
    const nm = nameInp ? String(nameInp.value || "").trim() : "";
    servers.push({ name: nm, url: urlInp ? String(urlInp.value || "").trim() : "", enabled: !!(enInp && enInp.checked),
      allow: byName[nm] || [] });
  });
  return saveAiConfig("mcp", { servers: servers });
}
function renderAiWorkflowList(){
  const box = $("#aiWorkflowList"); if(!box) return;
  const saved = getAiConfig("workflow");
  const flows = saved && Array.isArray(saved.flows) ? saved.flows : [];
  box.innerHTML = "";
  if(flows.length === 0){
    const empty = document.createElement("p");
    empty.className = "set-tip";
    empty.textContent = t("ai.noWorkflow","暂无工作流，点击「新建工作流」创建。");
    box.appendChild(empty);
    return;
  }
  flows.forEach(function(f, i){
    const sch = f.schedule || {};
    const row = document.createElement("div");
    row.className = "set-field";
    row.innerHTML = '<label for="aiWfName_'+i+'">' + t("p4.html.aiWorkflowLabel","工作流 ") + (i+1) + '</label>' +
      '<div class="ctl"><div class="btn-row">' +
      '<input id="aiWfName_'+i+'" placeholder="' + t("p4.html.aiNamePh","名称") + '" value="' + esc(f.name||"") + '" class="u-flex-1 u-min-w-80">' +
      '<input id="aiWfTrigger_'+i+'" placeholder="' + t("p4.html.aiTriggerPh","触发条件") + '" value="' + esc(f.trigger||"") + '" class="u-flex-2 u-min-w-120">' +
      '<select id="aiWfFreq_'+i+'" class="u-nowrap" title="' + t("wf.freqTitle","定时频率") + '">' +
        '<option value="off"' + (!sch.freq || sch.freq === "off" ? ' selected' : '') + '>' + t("wf.freqOff","不定时") + '</option>' +
        '<option value="daily"' + (sch.freq === "daily" ? ' selected' : '') + '>' + t("wf.freqDaily","每天") + '</option>' +
        '<option value="weekly"' + (sch.freq === "weekly" ? ' selected' : '') + '>' + t("wf.freqWeekly","每周") + '</option>' +
      '</select>' +
      /* v3.7.37：原生 <input type="time"> → 自研可编辑下拉（同上） */
      '<select id="aiWfTime_'+i+'" data-editable="1" class="u-nowrap" aria-label="' + t("wf.timeAria","执行时间") + '">'
        + timeOptionsHtml(sch.time || "09:00") + '</select>' +
      '<button type="button" class="addbtn sm" data-wf-del="'+i+'" data-sc="danger-muted" class="u-nowrap">' + t("p4.html.aiDeleteBtn","删除") + '</button>' +
      '</div></div>';
    box.appendChild(row);
  });
  $$("[data-wf-del]").forEach(function(btn){
    btn.onclick = function(){
      const idx = parseInt(btn.getAttribute("data-wf-del"), 10);
      const saved2 = getAiConfig("workflow") || {};
      const list = Array.isArray(saved2.flows) ? saved2.flows : [];
      list.splice(idx, 1);
      saved2.flows = list;
      saveAiConfig("workflow", saved2);
      renderAiWorkflowList();
    };
  });
}
/* v3.7.59：AI_BUILTIN_PLUGINS / renderAiPluginList 已删除。
   那 3 项（code_runner / web_search / file_reader）是"已有真实能力的假副本"——
   web_search 与 code_run 早就是 TOOLS 里的真工具（模型直接可调），勾选它们不改变任何东西；
   而本仓库 product-scope §四 的死 UI 规范明确写着「stub + 活 UI = 虚假功能」，
   连它自己的文案都写着"暂无执行代码，勾选状态仅保存配置"。
   真·插件市场是另一套（BUILTIN_PLUGINS / 概览页 store，10 个可安装插件），未受影响。 */
function renderAiSessHistory(){
  const box = $("#aiSessHistory"); if(!box) return;
  const saved = getAiConfig("session");
  const history = saved && Array.isArray(saved.history) ? saved.history : [];
  box.innerHTML = "";
  if(history.length === 0){
    const empty = document.createElement("p");
    empty.className = "set-tip";
    empty.textContent = t("ai.noSessHistory","暂无会话历史。");
    box.appendChild(empty);
    return;
  }
  history.slice(0, 20).forEach(function(h, i){
    const row = document.createElement("div");
    row.className = "set-switch";
    /* v3.7.59 安全修正：h.title / h.time 原样拼进 innerHTML。会话标题取自首条用户消息或 AI 生成，
       经导入 JSON 备份 / 云同步快照可被写成含标签的串 → 持久化 XSS（读走整个 localStorage）。
       esc() 内联写法同上，便于构建期门禁直接识别。 */
    row.innerHTML = "<div><div class=\"sw-label\">"+esc(h.title || (t("ai.sessPrefix","会话 ")+(i+1)))+"</div><div class=\"sw-sub\">"+esc(h.time || "")+"</div></div>";
    box.appendChild(row);
  });
}
function restoreAiMemory(){
  /* B4：预算/提醒阈值回填 —— 放在 saved 守卫**之前**：这两个字段的真身只在 cfg 里
     （ai_config_memory 不另存一份，免得两处值打架），从没点过「记忆配置保存」的老用户也要看得见现值。 */
  const cfgNow = (typeof getCfg === "function" ? (getCfg() || {}) : {});
  const cbEl = $("#aiCtxBudget"); if(cbEl && cfgNow.ctxBudgetTokens) cbEl.value = cfgNow.ctxBudgetTokens;
  const cwEl = $("#aiCtxWarnPct"); if(cwEl && cfgNow.ctxWarnPct) cwEl.value = cfgNow.ctxWarnPct;
  const saved = getAiConfig("memory"); if(!saved) return;
  const w = $("#aiMemWindow"); if(w && saved.windowSize) w.value = saved.windowSize;
  const lt = $("#aiMemLongTerm"); if(lt) lt.checked = !!saved.longTerm;
  const rg = $("#aiMemRag"); if(rg) rg.checked = !!saved.rag; // v3.4.7 批次六：RAG 注入开关回填
  const th = $("#aiMemThreshold"); if(th && saved.threshold !== null && saved.threshold !== undefined) th.value = saved.threshold;
  const st = $("#aiMemStrategy"); if(st && saved.strategy) st.value = saved.strategy;
}
function restoreAiSession(){
  const saved = getAiConfig("session"); if(!saved) return;
  const t = $("#aiSessTimeout"); if(t && saved.timeout) t.value = saved.timeout;
  const as = $("#aiSessAutosave"); if(as) as.checked = !!saved.autosave;
}
function restoreAiSkillsCustom(){
  const saved = getAiConfig("skills"); if(!saved || !saved.custom) return;
  const ta = $("#aiSkillsCustom"); if(ta) ta.value = saved.custom;
}
renderAiSkillsBuiltin();
restoreAiSkillsCustom();
renderAiMcpList();
renderAiWorkflowList();
restoreAiMemory();
restoreAiSession();
renderAiSessHistory();
$("#aiSkillsSave").onclick = function(){
  // v3.1.2 A-档：技能勾选直接读写 cfg.toolWhitelist（Agent 卡的同一处存储）——消除与「工具白名单」文本框双轨误导
  // 按 name 匹配（防顺序错配），勾选=true 写入白名单（白名单为空=全部）
  const boxes = $$("#aiSkillsBuiltin input[type=checkbox]");
  const boxByName = new Map();
  boxes.forEach(function(cb){
    const nm = cb.getAttribute("aria-label") || cb.id.replace(/^aiSkill_\d+_/, "");
    boxByName.set(nm, cb.checked);
  });
  const enabled = AI_BUILTIN_SKILLS.filter(function(s){ return boxByName.get(s.name) === true; }).map(function(s){ return s.name; });
  const cfg = getCfg() || {};
  if(enabled.length && enabled.length < AI_BUILTIN_SKILLS.length){
    cfg.toolWhitelist = enabled.join(",");
  } else {
    // 全选=清空白名单（语义=允许全部）
    delete cfg.toolWhitelist;
  }
  // cfg 通过 cfgSave 路径保存（确保回写一致）；此处直接 save 即可
  if(typeof saveCfg === "function"){ /* 走正常保存路径 */ }
  /* v3.7.102 第七片：这里存的是 cfg.toolWhitelist（**工具白名单**），而下面无条件 toast
     「白名单已同步到允许调用的工具」—— 写失败即谎报，且是**安全语义**：用户以为限制住了
     可调用的工具，实际是全放开。与第三/六片同型，补留痕；toast 文案不动（skills 主配置另存）。 */
  try{ save(PREFIX+"cfg", cfg); }catch(_e){
    try{ if(typeof pushDiag === "function") pushDiag("error", "tool whitelist persist failed: "+((_e&&_e.message)||_e), {where:"aiSkillsSave"}); }catch(_e2){}
  }
  // 同步自定义技能 JSON 的保存
  const customTa = $("#aiSkillsCustom");
  saveAiConfig("skills", {builtin: AI_BUILTIN_SKILLS.map(function(s){ return {name:s.name,desc:s.desc,enabled: boxByName.get(s.name)===true}; }), custom: customTa ? customTa.value : ""});
  // 同步 Agent 卡白名单文本框显示
  const twInp = $("#cfgToolWhitelist"); if(twInp) twInp.value = cfg.toolWhitelist || "";
  toast(t("ai.skillConfigSaved","技能配置已保存（白名单已同步到「允许调用的工具」）"));
};
$("#aiMcpAdd").onclick = function(){
  const saved = getAiConfig("mcp") || {};
  const servers = Array.isArray(saved.servers) ? saved.servers : [];
  servers.push({name: "", url: "", enabled: false});
  saved.servers = servers;
  saveAiConfig("mcp", saved);
  renderAiMcpList();
};
$("#aiMcpSave").onclick = function(){
  /* 2026-10-23：保留每台服务器已勾选的 allow（按名称继承）——旧实现在这里重建对象会把勾选抹掉 */
  const ok = persistAiMcpRows();
  if(!ok){ toast(t("common.saveFail","保存失败（可能是本地存储配额不足）")); return; }
  toast(t("ai.mcpConfigSaved","MCP 配置已保存"));
};
$("#aiWorkflowAdd").onclick = function(){
  const saved = getAiConfig("workflow") || {};
  const flows = Array.isArray(saved.flows) ? saved.flows : [];
  flows.push({name: "", trigger: ""});
  saved.flows = flows;
  saveAiConfig("workflow", saved);
  renderAiWorkflowList();
};
$("#aiWorkflowSave").onclick = function(){
  const flows = [];
  const box = $("#aiWorkflowList");
  const rows = box.querySelectorAll(".set-field");
  rows.forEach(function(row, i){
    const nameInp = row.querySelector("#aiWfName_"+i);
    const triggerInp = row.querySelector("#aiWfTrigger_"+i);
    const freqInp = row.querySelector("#aiWfFreq_"+i);
    const timeInp = row.querySelector("#aiWfTime_"+i);
    flows.push({name: nameInp?nameInp.value:"", trigger: triggerInp?triggerInp.value:"",
      schedule: {freq: freqInp?freqInp.value:"off", time: timeInp?timeInp.value:"09:00"},
      lastRun: (getAiConfig("workflow") && getAiConfig("workflow").flows && getAiConfig("workflow").flows[i] && getAiConfig("workflow").flows[i].lastRun) || 0});
  });
  saveAiConfig("workflow", {flows: flows});
  toast(t("ai.workflowConfigSaved","工作流配置已保存"));
};
$("#aiMemSave").onclick = function(){
  const w = $("#aiMemWindow");
  const lt = $("#aiMemLongTerm");
  const rg = $("#aiMemRag");
  const th = $("#aiMemThreshold");
  const st = $("#aiMemStrategy");
  saveAiConfig("memory", {
    windowSize: w ? Number(w.value) : 10,
    longTerm: lt ? lt.checked : false,
    rag: rg ? rg.checked : false, // v3.4.7 批次六：RAG 上下文注入开关（ragInjectContext 读 cfg.rag）
    threshold: th ? Number(th.value) : 0.7,
    strategy: st ? st.value : "recent"
  });
  // cfg.rag 同步（ragInjectContext 判定走主配置而非 ai_config_memory；只改这一个字段，不动 profiles）
  try{
    const cfg = getCfg() || {};
    cfg.rag = rg ? !!rg.checked : false;
    /* B4：预算与软提醒阈值也镜像进主配置 —— ctxBudgetTokens()/ctxWarnPct() 读的是 cfg，
       同 cfg.rag 一个道理（ai_config_memory 那份只是设置页回填用）。 */
    const cb = $("#aiCtxBudget");
    const cw = $("#aiCtxWarnPct");
    if(cb && cb.value !== "") cfg.ctxBudgetTokens = Number(cb.value);
    if(cw && cw.value !== "") cfg.ctxWarnPct = Number(cw.value);
    _cfgCache = cfg; // 与 saveCfg 同款缓存更新（save 内部不含此逻辑）
    save(PREFIX + "cfg", cfg);
    if(typeof renderCtxBudgetChip === "function") renderCtxBudgetChip();   // 改完立刻反映到输入条
  }catch(_e){
    /* v3.7.102 第七片：主配置（ai_config_memory）确实已存，所以不算全谎报；但 cfg.rag 这个
       镜像字段没同步 → 刷新后 RAG 开关回退，而用户刚看到「已保存」。属部分不一致，
       留一条诊断便于定位「开关怎么不生效」。 */
    try{ if(typeof pushDiag === "function") pushDiag("warn", "cfg.rag sync failed: "+((_e&&_e.message)||_e), {where:"aiMemSave"}); }catch(_e2){}
  }
  toast(t("ai.memoryConfigSaved","记忆配置已保存"));
};
$("#aiSessSave").onclick = function(){
  const sessTimeoutEl = $("#aiSessTimeout");
  const as = $("#aiSessAutosave");
  const saved = getAiConfig("session") || {};
  saveAiConfig("session", {
    timeout: sessTimeoutEl ? Number(sessTimeoutEl.value) : 30,
    autosave: as ? as.checked : true,
    history: saved.history || []
  });
  toast(t("ai.sessConfigSaved", "会话配置已保存"));
};
$("#aiSessClear").onclick = async function(){
  if(!await dangerConfirm({ message: t("ai.confirmClearSessHistory","确定清除所有 AI 会话历史？此操作不可撤销。") })) return;
  const saved = getAiConfig("session") || {};
  saved.history = [];
  saveAiConfig("session", saved);
  renderAiSessHistory();
  toast(t("ai.sessHistoryCleared","已清除所有会话历史"));
};
$("#cfgProfileNew").onclick = newProfile;
$("#cfgProfileDup").onclick = dupProfile;
$("#cfgProfileDel").onclick = delProfile;
$("#btnTheme").onclick = toggleTheme;
$("#btnCmd").onclick = openCmd;
$("#btnHelp").onclick = renderHelp;
/* 顶栏下载按钮：复用 doExport（导出 JSON 备份） */
const _btnDownload = $("#btnDownload"); if(_btnDownload) _btnDownload.onclick = doExport;
$("#btnRecover").onclick = recoverAutoBackup;
/* 批九：回收站从桌面导航收起后，设置「数据管理」卡保留直达入口（先退出设置抽屉页再切页）。 */
const _btnOpenRecycle = $("#btnOpenRecycle");
if(_btnOpenRecycle) _btnOpenRecycle.onclick = function(){
  try{ AppBridge._moveDrawerHome(); }catch(_e){ /* 抽屉复位失败仍尝试切页，不阻断 */ }
  const _dw = $("#drawer"); if(_dw){ _dw.classList.remove("drawer-page"); _dw.classList.remove("open"); }
  setActive("recycle"); render();
};


/* ---------- v1.9.7 侧栏「工具」组：专注工具浮层（v1.15 更多菜单已移除，此处仅剩 pomo/tracker 浮层） ---------- */
/* v2.3.1：浮层锚定按钮选择器——v2.1.0 两级菜单后按钮为 data-menu="plug-pomo/plug-tracker"，
   旧 data-pomo/data-tracker 属性已不存在于 DOM；两个都保留（历史兼容 + 现行入口）。
   注意不能带 "#side " 前缀：点击后 renderSide() 会重建侧栏，事件 target 已游离于文档外，
   其祖先链无 #side，closest("#side …") 永远 null → inToolBtn 守卫失效（浮层秒开秒关 bug）。 */
const TOOL_POP_ANCHOR_SEL = '[data-pomo], [data-tracker], [data-menu="plug-pomo"], [data-menu="plug-tracker"]';
function _closeAllToolPops(){
  $$(".tool-pop").forEach(function(p){ p.style.display = "none"; });
  $$(TOOL_POP_ANCHOR_SEL).forEach(function(b){
    try{ b.setAttribute("aria-expanded", "false"); }catch(e){ /* noop */ }
  });
}
AppBridge.toggleToolPop = toggleToolPop;
/* 切换笃行/时间追踪浮层：锚定侧栏按钮右侧（右缘溢出改左侧），再点同按钮=关闭 */
function toggleToolPop(popId, btn){
  const pop = document.getElementById(popId);
  if(!pop || !btn) return;
  const wasOpen = pop.style.display !== "none";
  _closeAllToolPops();
  if(wasOpen) return;
  pop.style.display = "";
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 250;
  let left = r.right + 8;
  if(left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 8);
  pop.style.left = left + "px";
  const top = Math.min(Math.max(8, r.top), Math.max(8, window.innerHeight - pop.offsetHeight - 8));
  pop.style.top = top + "px";
  try{ btn.setAttribute("aria-expanded", "true"); }catch(e){ /* noop */ }
}

// 点击浮层/菜单外关闭（点侧栏对应按钮本身不视为"外部"，交由 toggle 逻辑处理）
document.addEventListener("click", function(e){
  const t = e.target;
  const inToolBtn = !!(t && t.closest && t.closest(TOOL_POP_ANCHOR_SEL));
  $$(".tool-pop").forEach(function(p){
    if(p.style.display !== "none" && !p.contains(t) && !inToolBtn) p.style.display = "none";
  });
});
// Esc 一键收起浮层与菜单
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape") return;
  _closeAllToolPops();
});
// 消息预览文本也可点开消息中心（与铃铛同效）
(function(){
  const mp = $("#msgPreview");
  if(mp) mp.onclick = function(){ const b = $("#btnMessages"); if(b) b.click(); };
})();
/* ---------- v1.5-A 语言切换绑定 ---------- */
const _cfgLangSel = $("#cfgLang");
if(_cfgLangSel){
  _cfgLangSel.onchange = ()=>{
    const ok = setLang(_cfgLangSel.value);
    if(ok){
      try{ toast(t("msg.langSwitched","已切换语言"), "ok"); }catch(e){ /* noop */ }
      /* SCENARIOS / TOOL_APPS 等模块级常量在加载时就按当时语言求值，只 render() 换不掉它们
         （实测切完仍残留 41 处可见中文，而全新加载只剩 17 处用户数据）。
         markDirty 只调度重渲染、各写入点同步落盘、beforeunload 另有备份兜底 → 重载不丢数据。 */
      try{ location.reload(); }catch(e){ /* 非浏览器环境：降级为已完成的内存切换 */ }
    }
  };
}
$("#btnClearMem").onclick = async ()=>{ if(!await dangerConfirm({ message: t("mem.confirmClear","确定清空全部工作记忆？此操作不可恢复。") })) return; save(PREFIX+"memory",[]); updateAgentStatus(); toast(t("msg.memoryCleared","已清空工作记忆"),"ok"); };
$("#btnCancelGoal").onclick = ()=>{ const g=cancelGoal(); updateAgentStatus(); toast(g?(t("msg.goalCancelled","已取消目标「")+g.title+"」"):t("msg.noActiveGoal","当前无进行中目标"),"ok"); };

/* ---------- T3.4 通知提醒开关绑定 ---------- */
$("#cfgNotify").onchange = ()=>{
  const on = $("#cfgNotify").checked;
  setNotifyEnabled(on);
  if(on){
    toast(t("notify.enabled","已开启通知提醒"), "ok");
    startNotifyScheduler();
    try{ runNotifyCheck(); }catch(e){ /* noop */ }
  }else{
    toast(t("notify.disabled","已关闭通知提醒"), "ok");
  }
};

/* ---------- T3.2 联动规则管理事件绑定 ---------- */
/* 把指定 id 的链行替换为编辑行 */
function _enterChainEdit(id){
  const box = $("#linksBox"); if(!box) return;
  const links = getLinks();
  const l = links.find(x=>x.id===id); if(!l) return;
  const row = box.querySelector('.chain-row[data-id="'+id+'"]');
  if(!row) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = sanitizeHtml(_renderChainEditRow(l));
  row.replaceWith(tmp.firstChild);
  const kwInput = box.querySelector('.chain-edit-row[data-edit-id="'+id+'"] .chain-edit-kw');
  if(kwInput){ kwInput.focus(); kwInput.select(); }
}
/* 退出编辑行，恢复为普通链行 */
function _exitChainEdit(id){
  const box = $("#linksBox"); if(!box) return;
  const editRow = box.querySelector('.chain-edit-row[data-edit-id="'+id+'"]');
  if(!editRow) return;
  const links = getLinks();
  const l = links.find(x=>x.id===id); if(!l) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = sanitizeHtml(_renderChainRow(l));
  editRow.replaceWith(tmp.firstChild);
}
/* 添加新链按钮 */
$("#chainAddBtn").onclick = ()=>{
  const src = $("#chainAddSrc").value, kw = $("#chainAddKw").value, dst = $("#chainAddDst").value;
  const r = addCustomLink(src, kw, dst);
  if(!r.ok){ toast(t("msg.addFailed","添加失败")+"："+r.err, "warn"); return; }
  $("#chainAddKw").value = "";
  renderLinksBox();
  toast(t("chain.addedPrefix","已添加链：")+(SCENARIOS[src]&&SCENARIOS[src].name||src)+"→"+(SCENARIOS[dst]&&SCENARIOS[dst].name||dst), "ok");
};
/* 重置为默认按钮 */
$("#chainResetBtn").onclick = async ()=>{
  if(!await dangerConfirm({ message: t("chain.confirmReset","确定重置为默认联动规则？自定义规则将被清除。") })) return;
  resetCustomLinks();
  renderLinksBox();
  toast(t("chain.resetDone","已重置为默认联动规则"), "ok");
};
/* linksBox 事件委托：删除 / 编辑关键词 / 编辑目标场景 / 启用切换 */
$("#linksBox").addEventListener("click", async e=>{
  const target = e.target;
  const delBtn = target.closest("[data-del]");
  if(delBtn){ const id = delBtn.getAttribute("data-del"); if(!await dangerConfirm({ message: t("chain.confirmDelete", "确定删除这条联动规则？") })) return; removeCustomLink(id); renderLinksBox(); return; }
  const saveBtn = target.closest("[data-save]");
  if(saveBtn){
    const id = saveBtn.getAttribute("data-save");
    const editRow = saveBtn.closest(".chain-edit-row");
    const kw = editRow ? editRow.querySelector(".chain-edit-kw").value : "";
    const dst = editRow ? editRow.querySelector(".chain-edit-dst").value : "";
    const r = updateCustomLink(id, {kw, toSc: dst});
    if(!r.ok){ toast(t("msg.saveFailed", "保存失败：")+r.err, "warn"); return; }
    renderLinksBox();
    return;
  }
  const cancelBtn = target.closest("[data-cancel]");
  if(cancelBtn){ _exitChainEdit(cancelBtn.getAttribute("data-cancel")); return; }
  const editKw = target.closest("[data-edit-kw]");
  if(editKw){ _enterChainEdit(editKw.getAttribute("data-edit-kw")); return; }
  const editDst = target.closest("[data-edit-dst]");
  if(editDst){ _enterChainEdit(editDst.getAttribute("data-edit-dst")); return; }
});
$("#linksBox").addEventListener("change", e=>{
  const toggleEl = e.target;
  if(toggleEl.classList && toggleEl.classList.contains("chain-toggle")){
    const id = toggleEl.getAttribute("data-id");
    toggleCustomLink(id, toggleEl.checked);
    const row = toggleEl.closest(".chain-row");
    if(row){ row.classList.toggle("disabled", !toggleEl.checked); }
  }
});
$("#cmdOverlay").onclick = closeCmd;
$("#cmdInput").onkeydown = e=>{
  /* v3.7.8：↑↓ 改为**循环**（此前到顶/到底就停住，长列表里想回到第一条得狂按）。
     列表为空时不做处理，避免 cmdSel 变成 -1。 */
  const n = cmdItems.length;
  if(e.key==="ArrowDown"){ e.preventDefault(); if(!n) return; cmdSel=(cmdSel+1) % n; updateCmdSel(); }
  else if(e.key==="ArrowUp"){ e.preventDefault(); if(!n) return; cmdSel=(cmdSel-1+n) % n; updateCmdSel(); }
  else if(e.key==="Enter"){ e.preventDefault(); runCmd(cmdSel); }
  /* v3.7.10：Esc 分两级 —— 有查询词时先清空（常见于"打错了想重来"），空查询时才关闭面板。
     这样"清空"不需要全选删除，也避免误关面板丢掉最近使用上下文。 */
  else if(e.key==="Escape"){
    const inp=$("#cmdInput");
    if(inp && String(inp.value||"").trim()){ e.preventDefault(); inp.value=""; renderCmd(""); }
    else closeCmd();
  }
};
// L1：输入时实时过滤命令（openCmd 仅初次渲染空列表，此前打字不刷新）
$("#cmdInput").oninput = e=> renderCmd(e.target.value);

/* ---------- v1.4-E 协作/分享：设置抽屉新按钮事件绑定 ---------- */
/* 联动规则分享 / 导入 / 场景模板入口（按钮在 top.html 设置抽屉中声明）
 * 使用 nullish 守卫防御：测试环境若 DOM 尚未挂载对应按钮时不报错 */
const _btnChainShare = $("#btnChainShare"); if(_btnChainShare) _btnChainShare.onclick = openChainShareModal;
const _btnChainImport = $("#btnChainImport"); if(_btnChainImport) _btnChainImport.onclick = openChainImportModal;
const _btnSceneTemplate = $("#btnSceneTemplate"); if(_btnSceneTemplate) _btnSceneTemplate.onclick = openTemplateModal;

/* ---------- v1.6-C 数据可视化增强：甘特图 / 思维导图 / 自定义仪表盘按钮事件绑定 ---------- */
const _btnGantt = $("#btnGantt"); if(_btnGantt) _btnGantt.onclick = function(){ if(typeof openGanttModal === "function") openGanttModal(); };
const _btnGanttClose = $("#btnGanttClose"); if(_btnGanttClose) _btnGanttClose.onclick = function(){ if(typeof closeGanttModal === "function") closeGanttModal(); };
const _btnMindmap = $("#btnMindmap"); if(_btnMindmap) _btnMindmap.onclick = function(){ if(typeof openMindmapModal === "function") openMindmapModal(); };
const _btnMindmapClose = $("#btnMindmapClose"); if(_btnMindmapClose) _btnMindmapClose.onclick = function(){ if(typeof closeMindmapModal === "function") closeMindmapModal(); };
const _btnDashboard = $("#btnDashboard"); if(_btnDashboard) _btnDashboard.onclick = function(){ if(typeof openDashboardModal === "function") openDashboardModal(); };
const _btnDashboardClose = $("#btnDashboardClose"); if(_btnDashboardClose) _btnDashboardClose.onclick = function(){ if(typeof closeDashboardModal === "function") closeDashboardModal(); };
// 日历 / 自动化按钮绑定（之前从未接上：日历缺 modal + 无人调用 openAutomationModal）
const _btnCalendar = $("#btnCalendar");
if(_btnCalendar) _btnCalendar.onclick = function(){
  const m = $("#calendarModal");
  if(!m) return;
  const b = $("#calendarModalBody");
  if(b) b.innerHTML = sanitizeHtml(renderCalendarView(0));
  m.classList.add("show");
};
const _btnCalendarClose = $("#btnCalendarClose");
if(_btnCalendarClose) _btnCalendarClose.onclick = function(){ const m=$("#calendarModal"); if(m) m.classList.remove("show"); };

// 笃行 / 时间追踪 组件按钮（此前纯装饰，未绑定）
const _btnPomoStart = $("#btnPomoStart");
if(_btnPomoStart) _btnPomoStart.onclick = function(){ if(typeof startPomodoro === "function") startPomodoro(); };
const _btnPomoStop = $("#btnPomoStop");
if(_btnPomoStop) _btnPomoStop.onclick = function(){ if(typeof stopPomodoro === "function") stopPomodoro(); };
const _btnTrackerPause = $("#btnTrackerPause");
if(_btnTrackerPause) _btnTrackerPause.onclick = function(){ if(typeof pauseTracking === "function") pauseTracking(); };
const _btnTrackerStop = $("#btnTrackerStop");
if(_btnTrackerStop) _btnTrackerStop.onclick = function(){ if(typeof stopTracking === "function") stopTracking(); };
/* 弹窗背景点击关闭 */
(function setupVizModalBgClose(){
  ["ganttModal","mindmapModal","dashboardModal","calendarModal"].forEach(function(id){
    const m = document.getElementById(id);
    if(!m || m._bgCloseBound) return;
    m._bgCloseBound = true;
    m.addEventListener("click", function(e){
      if(e.target === m) m.classList.remove("show");
    });
  });
})();

/* ---------- v1.5-B 插件市场：注册插件按钮事件绑定 ---------- */
const _btnPluginAdd = $("#pluginAddBtn"); if(_btnPluginAdd) _btnPluginAdd.onclick = ()=>{
  const txt = $("#pluginAddJson").value.trim();
  if(!txt){ toast(t("plugin.pasteFirst","请先粘贴插件 JSON 定义"), "warn"); return; }
  const r = registerPluginFromJson(txt);
  if(!r.ok){ toast(r.err||t("api.registerFailed","注册失败"), "warn"); return; }
  $("#pluginAddJson").value = "";
  renderPluginBox();
  toast(t("plugin.registeredPrefix","已注册插件「")+r.id+t("plugin.registeredSuffix","」"), "ok");
};

/* ---------- v1.5-C 主题系统：主题编辑器按钮事件绑定 ---------- */
const _btnThemeNew = $("#btnThemeNew"); if(_btnThemeNew) _btnThemeNew.onclick = ()=>{ _openThemeEditor(null); };
const _btnThemeSave = $("#btnThemeSave"); if(_btnThemeSave) _btnThemeSave.onclick = ()=>{ _saveThemeFromEditor(); };
const _btnThemeCancel = $("#btnThemeCancel"); if(_btnThemeCancel) _btnThemeCancel.onclick = ()=>{ _closeThemeEditor(); };
const _btnThemeExport = $("#btnThemeExport"); if(_btnThemeExport) _btnThemeExport.onclick = ()=>{ _exportCurrentTheme(); };
const _btnThemeImport = $("#btnThemeImport"); if(_btnThemeImport) _btnThemeImport.onclick = ()=>{
  const area = $("#themeImportArea"); if(area) area.style.display = "block";
};
const _btnThemeImportConfirm = $("#btnThemeImportConfirm"); if(_btnThemeImportConfirm) _btnThemeImportConfirm.onclick = ()=>{ _importThemeFromJson(); };
const _btnThemeImportCancel = $("#btnThemeImportCancel"); if(_btnThemeImportCancel) _btnThemeImportCancel.onclick = ()=>{
  const area = $("#themeImportArea"); if(area) area.style.display = "none";
};
/* 主题选择下拉即时切换（v1.9.7 修复：所有主题统一即时生效。
   原 bug：仅特殊主题即时生效、light/dark/system 需点「保存设置」才有反应（历史记录，contrast 主题已于 v3.1.1 移除），
   表现为「点暗色未生效」「高对比度后再点亮/暗未生效」。
   统一路由：system → cfg+applyTheme（保留跟随系统语义）；其余 → setTheme（内部持久化+同步双状态源） */
const _cfgThemeSel = $("#cfgTheme");
if(_cfgThemeSel){
  /* 2026-10-20 P1-3：8 套实验主题默认隐藏；勾选后出现，选中实验主题时保持可见 */
  const _themeLabChk = $("#cfgThemeShowLab");
  if(_themeLabChk) _themeLabChk.onchange = ()=>{ try{ syncThemeLabOption(); }catch(e){ /* 忽略 */ } };
  _cfgThemeSel.onchange = ()=>{
    const v = _cfgThemeSel.value;
    if(!v) return;
    if(v === "system"){
      const cfg = getCfg(); cfg.theme = "system";
      /* v3.7.102：cfg 写不进去 = 用户选了「跟随系统」但刷新后回退，且下面还照常弹
         「已切换为跟随系统主题」—— 是**谎报成功**（与第三片 api 面同型），必须留痕。
         改主题是低频操作，无需一次性标记。 */
      try{ save(PREFIX+"cfg", cfg); }catch(e){
        try{ if(typeof pushDiag === "function") pushDiag("warn", "theme cfg persist failed: "+((e&&e.message)||e), {where:"cfgThemeSel.onchange"}); }catch(_e2){}
      }
      try{ localStorage.setItem(PREFIX + "theme", "system"); }catch(e2){ /* 静默降级 —— 上面那条只覆盖 cfg，主题键写不进去同样「刷新回退」，是同一句谎报的另一半 */
        try{ if(typeof pushDiag === "function") pushDiag("warn", "theme key persist failed: "+((e2&&e2.message)||e2), {where:"cfgThemeSel.onchange/themeKey"}); }catch(_e3){} }
      applyTheme();
      try{ toast(t("theme.switchedSystem","已切换为跟随系统主题"), "ok"); }catch(e){}
    }else{
      AppBridge.setTheme(v); // 全部预置主题与自定义统一走 setTheme（v3.1.1 起预置主题含 aurora；contrast 已移除）
      try{ toast(t("theme.switchedPrefix","已切换主题：") + (_cfgThemeSel.selectedOptions[0] && _cfgThemeSel.selectedOptions[0].textContent || v), "ok"); }catch(e){}
    }
    try{ updateTodoBar(); }catch(e3){ /* 消息栏预览非关键路径 */ }
  };
}

/* 任务卡片「分享」按钮：全局事件委托（绑在 #main 静态容器，不随 innerHTML 重建丢失）
 * data-share 属性携带任务 id，点击后生成分享链接并复制到剪贴板 */
(function setupTaskShareDelegate(){
  const main = $("#main");
  if(!main || main._shareBound) return;
  main._shareBound = true;
  main.addEventListener("click", (e)=>{
    const btn = e.target.closest("[data-share]");
    if(!btn) return;
    const id = btn.getAttribute("data-share");
    const tasks = getTasks();
    const task = tasks.find(x => x.id === id);
    if(!task){ toast(t("msg.taskNotFound", "任务不存在"), "warn"); return; }
    const link = generateShareLink(task);
    if(!link){ toast(t("msg.shareLinkFail", "生成分享链接失败"), "warn"); return; }
    /* R-33：原生 prompt → dangerPrompt。这一处不是"要用户输入"，只是**把链接摆出来让他复制**，
       所以 required:false、确认键改「关闭」，且输入框打开即全选 —— Ctrl+C 一步到位。
       原来那两层 try/catch 是给"原生 prompt 可能抛异常"兜底的，本组件不抛，随之删除。 */
    const showLinkForCopy = async ()=>{
      await dangerPrompt({ title: t("msg.copyShareLink", "复制此链接分享任务："), value: link,
        required: false, confirmText: t("common.close", "关闭") });
    };
    // 复制到剪贴板
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(link).then(()=>{
        toast(t("msg.shareLinkCopied", "分享链接已复制到剪贴板"), "ok");
      }).catch(()=>{
        // clipboard API 失败时回退到选中文本提示
        toast(t("msg.copyFailed", "复制失败，请手动复制链接"), "warn");
        showLinkForCopy();
      });
    }else{
      showLinkForCopy();
    }
  });
})();

/* 启动时检测 URL hash 中的 #share= 分享链接，展示只读任务卡片 */
/* 改为在 startup 后异步执行（setTimeout 0），避免模块加载阶段同步调用影响 jsdom 测试初始化 */
setTimeout(function(){ try{ checkSharedTaskOnLoad(); }catch(e){ /* noop */ } }, 0);

// ===== v1.4-F PWA 增强：离线指示 / 后台同步 / 安装弹窗 / Web Push =====
/* ---------- 离线操作同步队列（localStorage 兜底，SW 端用 IndexedDB） ---------- */
/**
 * 同步队列存储键（页面端用 localStorage 兜底；SW 端用 IndexedDB）
 */
const SYNC_QUEUE_KEY = PREFIX + "syncQueue";
const SYNC_TAG = "sync-tasks";

/**
 * 读取同步队列（页面端 localStorage 副本）。
 * @returns {Array<{op:string,payload:*,ts:number,id?:number}>}
 */
function getSyncQueue(){
  try { return load(SYNC_QUEUE_KEY, []) || []; } catch(e){ return []; }
}

/**
 * 持久化同步队列到 localStorage。
 * @param {Array} q - 队列数组
 */
/* 离线队列落盘失败的一次性标记（每次离线操作入队都会调用，重复报没有增量信息）。 */
let _syncQueueWarned = false;
function _saveSyncQueue(q){
  /* v3.7.102 第七片：这是**离线操作队列**的落盘，写失败 = 断网期间的操作在刷新后丢失。
     原注释只写「静默」，等于没评估过。补留痕。 */
  try { return save(SYNC_QUEUE_KEY, q); } catch(e){
    try{ if(!_syncQueueWarned && typeof pushDiag === "function"){ _syncQueueWarned = true; pushDiag("warn", "sync queue persist failed: "+((e&&e.message)||e), {where:"_saveSyncQueue"}); } }catch(_e2){}
  }
}

/**
 * 把离线操作入队（同时尝试注册 Background Sync）。
 * @param {string} op - 操作名（如 'task.create' / 'task.complete'）
 * @param {*} payload - 操作载荷
 * @returns {{ok:boolean, queued:number}} 入队结果与当前队列长度
 */
function enqueueSync(op, payload){
  try {
    const q = getSyncQueue();
    q.push({ op: op, payload: payload, ts: Date.now() });
    _saveSyncQueue(q);
    // 尝试注册 Background Sync（浏览器不支持时降级为 online 事件触发）
    registerBackgroundSync();
    return { ok: true, queued: q.length };
  } catch(e){
    if (typeof pushDiag === "function") pushDiag("error", "enqueueSync failed: "+(e&&e.message||e), {where:"enqueueSync"});
    return { ok: false, queued: -1 };
  }
}

/**
 * 清空同步队列（同步成功后调用）。
 */
function clearSyncQueue(){
  _saveSyncQueue([]);
}

/**
 * 注册 Background Sync（浏览器不支持时静默降级，online 事件兜底）。
 * @returns {Promise<boolean>} 是否注册成功
 */
async function registerBackgroundSync(){
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    if (!reg || !reg.sync || typeof reg.sync.register !== "function") return false;
    await reg.sync.register(SYNC_TAG);
    return true;
  } catch(e){ return false; }
}

/**
 * 触发同步：遍历队列逐条处理（页面端实现，作为 Background Sync 不可用时的降级）。
 * v1.11.1 [M6] 修复：未配置服务器端点时不再"模拟成功并清空"（原实现会把队列静默
 * 丢弃并谎报已同步）。真实部署：设置 SYNC_ENDPOINT 后按注释中的 fetch 实现发送。
 * @returns {Promise<{ok:number, fail:number, skipped:boolean}>}
 */
const SYNC_ENDPOINT = ""; // 真实部署时填写，如 "https://your-server/api/sync"
async function flushSyncQueue(){
  const q = getSyncQueue();
  if (!q.length) return { ok: 0, fail: 0, skipped: false };
  if (!SYNC_ENDPOINT) {
    // 未配置端点：保留队列（不清空、不谎报成功），交由调用方给出诚实提示
    return { ok: 0, fail: q.length, skipped: true };
  }
  let okCount = 0, failCount = 0;
  for (const item of q) {
    try {
      /* v3.7.53：此前这里只有 `okCount++`（真正的 fetch 被注释掉），而结尾 failCount===0 时
         会 clearSyncQueue() —— 一旦部署方填了 SYNC_ENDPOINT，就会**谎报成功并把整条队列丢掉**。
         与 v1.11.1「不谎报已同步」同一原则：改为真发真判，只有 2xx 才算成功、才允许清队列。 */
      const r = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item)
      });
      if (r && r.ok) okCount++; else failCount++;
    } catch(e) { failCount++; }
  }
  if (failCount === 0) clearSyncQueue();
  return { ok: okCount, fail: failCount, skipped: false };
}

/* ---------- 网络状态检测与离线指示横幅 ---------- */
/**
 * 显示离线横幅。
 */
function showOfflineBanner(){
  const el = $("#offlineBanner"); if(!el) return;
  el.classList.add("show");
  const retry = $("#btnRetrySync"); if(retry) retry.disabled = true;
}

/**
 * 隐藏离线横幅。
 */
function hideOfflineBanner(){
  const el = $("#offlineBanner"); if(!el) return;
  el.classList.remove("show");
}

/**
 * 更新离线横幅的"重试同步"按钮状态。
 * @param {boolean} syncing - 是否正在同步
 */
function setSyncRetryState(syncing){
  const btn = $("#btnRetrySync"); if(!btn) return;
  btn.disabled = !!syncing;
  btn.textContent = syncing ? t("pwa.syncing","同步中…") : t("pwa.syncNow","立即同步");
}

/**
 * 检测当前网络状态并更新 UI。
 * @returns {boolean} 是否在线
 */
function updateOnlineStatus(){
  const online = (typeof navigator !== "undefined") ? navigator.onLine : true;
  if (online) {
    hideOfflineBanner();
  } else {
    showOfflineBanner();
  }
  return online;
}

/**
 * 初始化网络状态监听：绑定 online/offline 事件 + 初始状态检测。
 * 在线恢复时自动触发同步队列 flush + toast 提示。
 */
function initNetworkMonitor(){
  if (typeof window === "undefined") return;
  // 初始状态
  updateOnlineStatus();
  // 在线恢复：隐藏横幅 + 触发同步 + toast
  window.addEventListener("online", async () => {
    hideOfflineBanner();
    try {
      const q = getSyncQueue();
      if (q.length > 0) {
        setSyncRetryState(true);
        const r = await flushSyncQueue();
        setSyncRetryState(false);
        // v1.11.1 [M6]：未配置同步端点时如实提示，不谎报"已同步"
        if (r.skipped) { try { toast(t("pwa.onlineSyncSkippedPrefix","已恢复在线（未配置同步服务器，")+r.fail+t("pwa.onlineSyncSkippedSuffix"," 条离线操作仅保存在本地）"), "warn"); } catch(e){ /* noop */ } }
        else { try { toast(t("pwa.onlineSyncedPrefix","已恢复在线，已同步 ")+r.ok+t("pwa.onlineSyncedSuffix"," 条离线操作"), "ok"); } catch(e){ /* noop */ } }
      } else {
        try { toast(t("notify.online","已恢复在线"), "ok"); } catch(e){ /* noop */ }
      }
    } catch(e) {
      setSyncRetryState(false);
      try { toast(t("pwa.onlineSyncFailed","已恢复在线（同步失败，待下次重试）"), "warn"); } catch(e2){ /* noop */ }
    }
  });
  // 离线：显示横幅
  window.addEventListener("offline", () => {
    showOfflineBanner();
    // v1.11.1 [M6]：不再承诺"自动同步"（当前未配置同步服务器）
    try { toast(t("pwa.offlineLocal","已离线，操作将保存在本地"), "warn"); } catch(e){ /* noop */ }
  });
}

/* ---------- 安装体验优化：beforeinstallprompt 捕获 + 自定义弹窗 ---------- */
/**
 * 全局 deferredPrompt：beforeinstallprompt 事件捕获后暂存。
 */
let _deferredInstallPrompt = null;

/**
 * 检测应用是否已安装（display-mode: standalone 或 navigator.standalone）。
 * @returns {boolean}
 */
function isAppInstalled(){
  try {
    // CSS 媒体查询：display-mode: standalone / fullscreen / minimal-ui
    if (window.matchMedia && typeof window.matchMedia === "function") {
      if (window.matchMedia("(display-mode: standalone)").matches) return true;
      if (window.matchMedia("(display-mode: fullscreen)").matches) return true;
      if (window.matchMedia("(display-mode: minimal-ui)").matches) return true;
    }
    // iOS Safari standalone
    if (typeof navigator !== "undefined" && navigator.standalone === true) return true;
    return false;
  } catch(e){ return false; }
}

/**
 * 显示自定义安装弹窗。
 */
function showInstallModal(){
  const el = $("#installModal"); if(!el) return;
  el.classList.add("show");
}

/**
 * 隐藏自定义安装弹窗。
 */
function hideInstallModal(){
  const el = $("#installModal"); if(!el) return;
  el.classList.remove("show");
}

/**
 * 显示顶栏安装按钮（仅未安装 + 已捕获 beforeinstallprompt 时调用）。
 */
function showInstallButton(){
  const btn = $("#btnInstall"); if(!btn) return;
  btn.classList.add("show");
}

/**
 * 隐藏顶栏安装按钮。
 */
function hideInstallButton(){
  const btn = $("#btnInstall"); if(!btn) return;
  btn.classList.remove("show");
}

/**
 * 触发安装：调用 deferredPrompt.prompt()，等待用户选择。
 * @returns {Promise<boolean>} 用户是否接受安装
 */
async function promptInstall(){
  if (!_deferredInstallPrompt) return false;
  try {
    await _deferredInstallPrompt.prompt();
    const choice = await _deferredInstallPrompt.userChoice;
    const accepted = (choice && choice.outcome === "accepted");
    // 用完后清空 deferredPrompt（一次性 API）
    _deferredInstallPrompt = null;
    hideInstallButton();
    hideInstallModal();
    if (accepted) {
      try { toast(t("pwa.installing","安装中…请稍候"), "ok"); } catch(e){ /* noop */ }
    }
    return accepted;
  } catch(e) {
    _deferredInstallPrompt = null;
    return false;
  }
}

/**
 * 初始化安装体验：捕获 beforeinstallprompt + appinstalled 事件。
 * 已安装时不显示安装提示。
 */
function initInstallPrompt(){
  if (typeof window === "undefined") return;
  // 已安装：不显示任何安装提示
  if (isAppInstalled()) {
    hideInstallButton();
    return;
  }
  // 捕获 beforeinstallprompt：阻止默认提示，存为 deferredPrompt
  window.addEventListener("beforeinstallprompt", (e) => {
    try { e.preventDefault(); } catch(e2){ /* noop */ }
    _deferredInstallPrompt = e;
    // 显示顶栏安装按钮（用户可主动点击触发安装弹窗）
    showInstallButton();
  });
  // 安装成功：记录 + 隐藏按钮/弹窗
  window.addEventListener("appinstalled", () => {
    _deferredInstallPrompt = null;
    hideInstallButton();
    hideInstallModal();
    try { toast(t("pwa.installedToDesktop","已安装到桌面，可从桌面快捷启动"), "ok"); } catch(e){ /* noop */ }
    // 记录已安装状态（持久化，下次启动不再提示）
    try { save(PREFIX + "pwa_installed", { ts: Date.now() }); } catch(e2){ /* noop —— 但「已安装」没记住：下次启动还会再提示安装，用户会以为上次没装上 */
      try{ if(typeof pushDiag === "function") pushDiag("warn", "pwa_installed persist failed: "+((e2&&e2.message)||e2), {where:"appinstalled"}); }catch(_e3){} }
  });
}

/* ---------- Web Push 订阅框架 ---------- */
/**
 * VAPID 公钥（v3.7.156：从服务端 GET /api/notifications/vapid-public-key 取真值）。
 * 此前是写死的假公钥（非法 P-256 点 ⇒ pushManager.subscribe 必抛 DataError）——
 * 订阅开关看着能打开，服务器却永远无法推送。公钥本就是下发给浏览器的公开值，
 * 无需鉴权；拉取失败则拒绝订阅 —— 不允许回落到假公钥（那只会再制造一次
 * 「订阅成功」的假象）。调度器推送时也用同一对 VAPID 密钥，两侧天然一致。
 */
let _vapidPublicKeyCache = null;
async function _getVapidPublicKey(){
  if(_vapidPublicKeyCache) return _vapidPublicKeyCache;
  if(typeof window === "undefined" || typeof window.apiFetch !== "function") return null;
  try{
    const r = await window.apiFetch("/api/notifications/vapid-public-key", { method: "GET" });
    if(r && r.ok && r.data && typeof r.data.publicKey === "string" && r.data.publicKey){
      _vapidPublicKeyCache = r.data.publicKey;
      return _vapidPublicKeyCache;
    }
  }catch(e){
    try{ if(typeof pushDiag === "function") pushDiag("warn", "vapid public key fetch failed: "+((e&&e.message)||e), {where:"_getVapidPublicKey"}); }catch(_e2){}
  }
  return null;
}

/**
 * 把 base64url 字符串转为 Uint8Array（PushManager.subscribe 需要 applicationServerKey 为 Uint8Array）。
 * @param {string} base64 - base64url 编码的字符串
 * @returns {Uint8Array}
 */
function _base64ToUint8Array(base64){
  try {
    const padding = "=".repeat((4 - base64.length % 4) % 4);
    const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(b64);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
    return arr;
  } catch(e){ return new Uint8Array(0); }
}

/**
 * 检测浏览器是否支持 Push API。
 * @returns {boolean}
 */
function isPushSupported(){
  try {
    return (typeof navigator !== "undefined" && "serviceWorker" in navigator &&
            "PushManager" in window && "Notification" in window);
  } catch(e){ return false; }
}

/**
 * 获取当前 Push 订阅状态。
 * @returns {Promise<{subscribed:boolean, subscription:PushSubscription|null}>}
 */
async function getPushSubscriptionState(){
  if (!isPushSupported()) return { subscribed: false, subscription: null };
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return { subscribed: !!sub, subscription: sub };
  } catch(e){ return { subscribed: false, subscription: null }; }
}

/**
 * 订阅 Web Push：请求通知权限 + 调用 pushManager.subscribe。
 * @returns {Promise<{ok:boolean, err?:string, subscription?:PushSubscription}>}
 */
async function subscribePush(){
  if (!isPushSupported()) return { ok: false, err: t("pwa.pushUnsupported","浏览器不支持 Web Push") };
  try {
    // 1. 请求通知权限
    if (Notification.permission === "default") {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return { ok: false, err: t("pwa.notifyDenied","通知权限被拒绝") };
    } else if (Notification.permission === "denied") {
      return { ok: false, err: t("pwa.notifyDeniedHint","通知权限被拒绝，请在浏览器设置中允许") };
    }
    // 2. 从服务端取 VAPID 公钥（v3.7.156：此前用写死的假公钥，subscribe 必抛错）
    const vapidKey = await _getVapidPublicKey();
    if(!vapidKey) return { ok: false, err: t("pwa.vapidUnavailable","无法从服务器获取推送公钥，暂不可订阅") };
    // 3. 调用 pushManager.subscribe
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: _base64ToUint8Array(vapidKey)
    });
    // 4. 订阅上报服务端（v3.7.156：此前只写 localStorage，服务端 pushSubs 恒空 ⇒
    //    定时提醒永远不会推到这台设备）。登记失败 = 三处状态不一致（浏览器已订阅、
    //    服务器不知道），此时撤销本地订阅并报错 —— 宁可让用户再点一次，
    //    也不留「已订阅但收不到」的假绿。
    if(typeof window === "object" && typeof window.apiPushSubscribe === "function"){
      try{
        const r = await window.apiPushSubscribe(sub.toJSON());
        if(!r || !r.ok) throw new Error("server rejected push subscription");
      }catch(e){
        try{ await sub.unsubscribe(); }catch(e2){
          /* 撤销也失败：浏览器侧订阅仍在，但服务器没有登记 —— 推送也不会到达。
             不吞：留痕， next refreshPushUI 会显示「已订阅」但服务器侧是空的，
             这条 warn 是此时唯一的排查线索。 */
          try{ if(typeof pushDiag === "function") pushDiag("error", "push rollback unsubscribe failed: "+((e2&&e2.message)||e2), {where:"subscribePush"}); }catch(_e4){}
        }
        try{ if(typeof pushDiag === "function") pushDiag("warn", "push subscribe upload failed: "+((e&&e.message)||e), {where:"subscribePush"}); }catch(_e3){}
        return { ok: false, err: t("pwa.subscribeUploadFailed","订阅已创建但未登记到服务器，已撤销，请重试") };
      }
    }
    /* v3.7.102 第七片：订阅状态落盘失败 → 下次启动显示「未订阅」，与用户直觉不符（订阅其实还在）。 */
    try { save(PREFIX + "push_subscription", { endpoint: sub.endpoint, ts: Date.now() }); } catch(e){
      try{ if(typeof pushDiag === "function") pushDiag("warn", "push subscription persist failed: "+((e&&e.message)||e), {where:"subscribePush"}); }catch(_e2){}
    }
    return { ok: true, subscription: sub };
  } catch(e){
    return { ok: false, err: (e && e.message) || String(e) };
  }
}

/**
 * 取消订阅 Web Push。
 * @returns {Promise<{ok:boolean, err?:string}>}
 */
async function unsubscribePush(){
  try {
    const state = await getPushSubscriptionState();
    if (!state.subscription) return { ok: true }; // 本就未订阅
    // v3.7.156：先通知服务端删登记（endpoint 由服务端按 userId 校验归属）。
    // 本地取消成功但服务端不知道 ⇒ 服务器继续往死 endpoint 推送（每次发送失败一次）。
    // 这里是 best-effort：服务端删除失败不阻断本地取消 —— 本地 unsub 成功后
    // 浏览器不再接收，服务端那条发不出去的订阅会在发送失败侧留痕。
    if(typeof window === "object" && typeof window.apiPushUnsubscribe === "function"){
      try{
        const r = await window.apiPushUnsubscribe(state.subscription.endpoint);
        if(!r || !r.ok) throw new Error("server rejected push unsubscribe");
      }catch(e){
        try{ if(typeof pushDiag === "function") pushDiag("warn", "push unsubscribe upload failed: "+((e&&e.message)||e), {where:"unsubscribePush"}); }catch(_e2){}
      }
    }
    const ok = await state.subscription.unsubscribe();
    if (ok) {
      /* v3.7.105（云同步契约 · 阶段1/C1）：改走共享安全删除，语义不变（同样吞异常）；删除进变更日志（门控）。 */
      _sharedSafeLSRemove(PREFIX + "push_subscription");
    }
    return { ok: ok };
  } catch(e){
    return { ok: false, err: (e && e.message) || String(e) };
  }
}

/* 2026-11-27：SW 广播的「订阅轮换」消息此前**零消费者**——浏览器轮换订阅后推送静默中断
   （定时提醒收不到，用户不知情）。收到 PUSH_SUBSCRIPTION_CHANGE 且本机确实订阅过
   （有 push_subscription 记录）才走 subscribePush 重订阅：未开启推送的用户不被静默创建。
   后台维护不弹 toast；失败留痕（pushRotation）。 */
if(typeof navigator !== "undefined" && navigator.serviceWorker && typeof navigator.serviceWorker.addEventListener === "function"){
  navigator.serviceWorker.addEventListener("message", function(ev){
    const d = ev && ev.data;
    if(!d || d.type !== "PUSH_SUBSCRIPTION_CHANGE") return;
    let had = null;
    try{ had = load(PREFIX + "push_subscription", null); }catch(_){ had = null; }
    if(!had || !had.endpoint) return;
    subscribePush().then(function(r){
      if(!r || !r.ok){
        try{ if(typeof pushDiag === "function") pushDiag("warn", "push rotation re-subscribe failed: "+((r&&r.err)||"unknown"), {where:"pushRotation"}); }catch(_){}
      }
    }).catch(function(e){
      try{ if(typeof pushDiag === "function") pushDiag("warn", "push rotation re-subscribe error: "+((e&&e.message)||e), {where:"pushRotation"}); }catch(_){}
    });
  });
}

/**
 * 发送测试通知（本地 Notification，不经过推送服务器）。
 * @returns {Promise<{ok:boolean, err?:string}>}
 */
async function sendTestPushNotification(){
  try {
    if (typeof Notification === "undefined") return { ok: false, err: t("pwa.notifyUnsupported","浏览器不支持通知") };
    if (Notification.permission !== "granted") {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return { ok: false, err: t("pwa.notifyDenied","通知权限被拒绝") };
    }
    // 优先通过 SW 显示（与 push 事件一致），降级为页面 Notification
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === "function") {
          await reg.showNotification(t("app.name") + t("pwa.testNotifySuffix"," · 测试通知"), {
            body: t("pwa.testNotifyBody","如果你看到这条通知，说明 Web Push 框架工作正常。"),
            icon: "./icon.svg",
            tag: "wb-push-test"
          });
          return { ok: true };
        }
      } catch(e){ /* 降级 —— 走下面的普通 Notification 回退；但回退也可能失败，失败时用户只看到「没弹通知」，原因要查得到 */
        try{ if(typeof pushDiag === "function") pushDiag("warn", "sw showNotification failed, falling back: "+((e&&e.message)||e), {where:"testNotification"}); }catch(_e3){} }
    }
    new Notification(t("app.name") + t("pwa.testNotifySuffix"," · 测试通知"), {
      body: t("pwa.testNotifyBody","如果你看到这条通知，说明 Web Push 框架工作正常。"),
      icon: "./icon.svg",
      tag: "wb-push-test"
    });
    return { ok: true };
  } catch(e){
    return { ok: false, err: (e && e.message) || String(e) };
  }
}

/**
 * 更新 Push 订阅 UI（开关状态 + 文案 + 按钮可用性）。
 */
async function refreshPushUI(){
  const cb = $("#cfgPush");
  const statusEl = $("#pushStatus");
  const subBtn = $("#btnPushSubscribe");
  const unsubBtn = $("#btnPushUnsubscribe");
  const testBtn = $("#btnPushTest");
  if (!isPushSupported()) {
    if (cb) cb.disabled = true;
    if (subBtn) subBtn.disabled = true;
    if (unsubBtn) unsubBtn.disabled = true;
    if (testBtn) testBtn.disabled = true;
    if (statusEl) statusEl.textContent = t("pwa.pushApiUnsupported","浏览器不支持 Web Push API。");
    return;
  }
  const state = await getPushSubscriptionState();
  if (cb) cb.checked = state.subscribed;
  if (subBtn) subBtn.disabled = state.subscribed;
  if (unsubBtn) unsubBtn.disabled = !state.subscribed;
  if (testBtn) testBtn.disabled = !state.subscribed;
  if (subBtn) subBtn.classList.toggle("active", state.subscribed);
  if (statusEl) {
    if (state.subscribed) {
      statusEl.textContent = t("pwa.subscribedEndpoint","已订阅推送通知。endpoint: ") + (state.subscription && state.subscription.endpoint ? state.subscription.endpoint.slice(0, 60) + "…" : "(unknown)");
    } else {
      statusEl.textContent = t("pwa.notSubscribed","未订阅。开启后将向浏览器推送任务到期与断链提醒。");
    }
  }
}

/**
 * 初始化 Push 订阅 UI 事件绑定。
 */
function initPushUI(){
  const subBtn = $("#btnPushSubscribe");
  const unsubBtn = $("#btnPushUnsubscribe");
  const testBtn = $("#btnPushTest");
  const cb = $("#cfgPush");
  if (subBtn) subBtn.onclick = async () => {
    const r = await withLoading(subBtn, subscribePush());
    if (r.ok) {
      try { toast(t("pwa.subscribed","已订阅推送通知"), "ok"); } catch(e){ /* noop */ }
    } else {
      try { toast(t("pwa.subscribeFailedPrefix","订阅失败：") + (r.err || t("tool.unknownErrorMsg", "未知错误")), "warn"); } catch(e){ /* noop */ }
    }
    refreshPushUI();
  };
  if (unsubBtn) unsubBtn.onclick = async () => {
    const r = await unsubscribePush();
    if (r.ok) {
      try { toast(t("pwa.unsubscribed","已取消推送订阅"), "ok"); } catch(e){ /* noop */ }
    } else {
      try { toast(t("pwa.unsubscribeFailedPrefix","取消失败：") + (r.err || t("tool.unknownErrorMsg", "未知错误")), "warn"); } catch(e){ /* noop */ }
    }
    refreshPushUI();
  };
  if (testBtn) testBtn.onclick = async () => {
    const r = await sendTestPushNotification();
    if (!r.ok) {
      try { toast(t("pwa.testNotifyFailedPrefix","测试通知失败：") + (r.err || t("tool.unknownErrorMsg", "未知错误")), "warn"); } catch(e){ /* noop */ }
    }
  };
  if (cb) cb.onchange = async () => {
    if (cb.checked) {
      const r = await subscribePush();
      if (!r.ok) {
        cb.checked = false;
        try { toast(t("pwa.subscribeFailedPrefix","订阅失败：") + (r.err || t("tool.unknownErrorMsg", "未知错误")), "warn"); } catch(e){ /* noop */ }
      } else {
        try { toast(t("pwa.subscribed","已订阅推送通知"), "ok"); } catch(e){ /* noop */ }
      }
    } else {
      const r = await unsubscribePush();
      if (!r.ok) {
        try { toast(t("pwa.unsubscribeFailedPrefix","取消失败：") + (r.err || t("tool.unknownErrorMsg", "未知错误")), "warn"); } catch(e){ /* noop */ }
      } else {
        try { toast(t("pwa.unsubscribed","已取消推送订阅"), "ok"); } catch(e){ /* noop */ }
      }
    }
    refreshPushUI();
  };
  // 初始 UI 状态
  refreshPushUI();
}

/* ---------- 安装弹窗 / 顶栏安装按钮事件绑定 ---------- */
function bindInstallUI(){
  const btnConfirm = $("#btnInstallConfirm");
  const btnLater = $("#btnInstallLater");
  const btnTopInstall = $("#btnInstall");
  if (btnConfirm) btnConfirm.onclick = () => { promptInstall(); };
  if (btnLater) btnLater.onclick = () => { hideInstallModal(); };
  if (btnTopInstall) btnTopInstall.onclick = () => {
    // 顶栏安装按钮：有 deferredPrompt 时直接触发安装，否则显示弹窗
    if (_deferredInstallPrompt) {
      showInstallModal();
    } else {
      // 没有 deferredPrompt（可能浏览器不支持或已安装）：提示用户
      try { toast(t("pwa.noInstallPrompt","当前浏览器未提供安装提示，可使用浏览器菜单「添加到主屏幕/安装应用」"), "warn"); } catch(e){ /* noop */ }
    }
  };
  // ESC 关闭安装弹窗
  if (typeof document !== "undefined") {
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const modal = $("#installModal");
        if (modal && modal.classList.contains("show")) hideInstallModal();
      }
    });
  }
}

/* ---------- 离线横幅"立即同步"按钮 ---------- */
function bindOfflineBanner(){
  const btn = $("#btnRetrySync");
  if (btn) btn.onclick = async () => {
    if (btn.disabled) return;
    setSyncRetryState(true);
    try {
      const r = await flushSyncQueue();
      // v1.11.1 [M6]：未配置同步端点时如实提示，不谎报"已同步"
      if (r.skipped) { try { toast(t("pwa.syncSkippedPrefix","未配置同步服务器，")+r.fail+t("pwa.syncSkippedSuffix"," 条操作仅保存在本地"), "warn"); } catch(e){ /* noop */ } }
      else { try { toast(t("pwa.syncedPrefix","已同步 ")+r.ok+t("pwa.syncedSuffix"," 条操作")+(r.fail>0?t("pwa.syncedFailMid","，")+r.fail+t("pwa.syncedFailSuffix"," 条失败"):""), r.fail>0?"warn":"ok"); } catch(e){ /* noop */ } }
    } catch(e) {
      try { toast(t("pwa.syncFailedRetry","同步失败，请稍后重试"), "warn"); } catch(e2){ /* noop */ }
    }
    setSyncRetryState(false);
  };
}

/* ---------- v1.4-F 初始化入口：在 DOM 就绪后绑定所有 PWA 增强 ---------- */
function initPWAEnhancements(){
  try {
    initNetworkMonitor();
    /* v3.7.71 跨标签页数据守护（路线项②）：storage 事件只在**其它**标签页写入时触发。
       双开窗口此前=后写覆盖先写且互不感知（全仓 0 处 storage 监听）。
       最小正确实现：节流提示「数据已在其他窗口修改」，不自动刷新（防止打断用户输入）；
       用户点击后走既有刷新路径。节流 30s 防多键连改刷屏。 */
    let _xTabToastAt = 0;
    window.addEventListener("storage", function(e){
      if(!e.key || e.key.indexOf("wb_agent_") !== 0) return;
      if(e.key === "wb_agent_cfg") return; // 配置类写入（如主题）不提示
      const now = Date.now();
      if(now - _xTabToastAt < 30000) return;
      _xTabToastAt = now;
      try{
        toast(t("ai.xtabChanged","检测到其他窗口修改了数据，为避免互相覆盖请刷新本窗口"), "warn", 6000);
      }catch(_e){ /* toast 不可用时静默（如页面尚未就绪） */ }
    });
    initInstallPrompt();
    bindInstallUI();
    bindOfflineBanner();
    initPushUI();
  } catch(e){
    if (typeof pushDiag === "function") pushDiag("error", "initPWAEnhancements failed: "+(e&&e.message||e), {where:"initPWA"});
  }
}

// DOM 已就绪（脚本在 body 末尾执行）时立即初始化；jsdom 测试环境也兼容
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPWAEnhancements);
  } else {
    initPWAEnhancements();
  }
}

// ===== Bootstrap (启动) =====
/* ---------- 启动 ---------- */
// PWA Service Worker 注册 + 更新检测（失败静默；jsdom/Electron 无 serviceWorker 时自动跳过）
// SW 字节变化不等于应用版本变化；所有更新信号统一以线上 BUILD_TAG 为准。
document.addEventListener("click", function(e){
  if(e.target && e.target.closest && e.target.closest("#swUpdateReadyBtn")) _promptSwReload(true);
});
let _swReloadPrompted = false;
function _promptSwReload(force, emphatic){
  if(_swReloadPrompted && !force) return;
  _swReloadPrompted = true;
  const toastEl = toast(t("msg.newVersionReady", "新版本已就绪，点击刷新"), "ok");
  if(toastEl){
    toastEl.dataset.wbSwUpdate = "1";
    toastEl.style.cursor = "pointer";
    if(emphatic) toastEl.style.fontWeight = "700";
    toastEl.addEventListener("click", function(){ try{ location.reload(); }catch(e){ /* noop */ } });
  }
}
function _swMarkUpdateReady(emphatic){
  const first = swUpdateState() !== "pending";
  _swSetUpdatePending(true);
  if(first){
    appendFoot();
  }
  _promptSwReload(false, emphatic);
}
if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  // v3.6.4：updateViaCache:'none' —— SW 脚本自身也绕过 HTTP 缓存，让每次导航都真实比对字节，
  // 避免 GitHub Pages 缓存头（约 10 分钟）叠加浏览器节流把 SW 更新检查推迟到 ~24h 之后。
  navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" }).then(function(reg){
    // 主动检查更新（浏览器默认约 24h 才检查一次；每次打开都检查，保证修复尽快可见）
    try{ reg.update(); }catch(e){ /* noop */ }
    reg.addEventListener("updatefound", function(){
      const nw = reg.installing; if(!nw) return;
      nw.addEventListener("statechange", function(){
        if(nw.state === "activated") _swCheckForUpdate();
      });
    });
    // 多标签页场景：另一标签已触发更新且新 SW 已就绪
    if(reg.waiting) _swCheckForUpdate();
  }).catch(function () { /* 静默失败 */ });

  /* 唯一查询参数避开旧 SW 的离线缓存回退；no-store 同时阻止 HTTP 与 Cache Storage。 */
  let _swVersionCheck = null;
  let _swHandledLiveVersion = "";
  const _swCheckForUpdate = function(emphatic){
    if(_swVersionCheck) return _swVersionCheck;
    _swVersionCheck = Promise.resolve().then(function(){
      return fetch("./agent-workbench.html?wb_update_check=" + Date.now(), { cache: "no-store", credentials: "omit" });
    })
      .then(function(r){ return r.ok ? r.text() : null; })
      .then(function(txt){
        if(!txt) return;
        var mLive = txt.match(/BUILD_TAG\s*=\s*"([^"]+)"/);
        var mMine = String(BUILD_TAG || "");
        if(!mLive || !mLive[1]) return;
        if(mLive[1] === mMine){
          _swHandledLiveVersion = "";
          if(swUpdateState() === "pending"){
            _swSetUpdatePending(false);
            _swReloadPrompted = false;
            appendFoot();
            Array.from(document.querySelectorAll("#toasts .toast[data-wb-sw-update]")).forEach(function(el){
              el.remove();
            });
          }
          return;
        }
        if(_swHandledLiveVersion === mLive[1]) return;
        _swHandledLiveVersion = mLive[1];
        _swMarkUpdateReady(!!emphatic);
        Promise.resolve().then(function(){ return navigator.serviceWorker.getRegistration(); })
          .then(function(rg){ if(rg) rg.update(); })
          .catch(function(){ return null; });
      })
      .catch(function(){ return null; })
      .finally(function(){ _swVersionCheck = null; });
    return _swVersionCheck;
  };
  _swCheckForUpdate(true);
}
/* v3.7.148：带模式版本门控 —— 旧版本打开新数据时只读告警、不跑迁移（见 data-migrate 的 migrateWithSchema） */
migrateWithSchema();
seed();

/* v3.7.66：把 manifest.json 的三个 shortcuts 落到真实视图。
   此前它们指向 ./#overview、./#stats、./#settings，但全仓只有 src/ui-guide.js:188（指南锚点）
   与 :256（#share= 只读分享）读 location.hash —— 也就是说从桌面图标 / 主屏快捷方式进来，
   只会落到上次退出时的视图，快捷方式形同虚设（按 product-scope 的纪律：入口存在但无接线＝虚假功能）。
   这里只认这三个已知片段并复用应用既有的切换入口（setActive / openDrawer），
   不自己拼 DOM；其余 hash 一律不碰，避免抢 ui-guide 的锚点语义。 */
function applyStartHash(){
  let hash = "";
  try{
    hash = String((typeof location !== "undefined" && location.hash) || "").replace(/^#/, "").trim().toLowerCase();
  }catch(e){ return ""; }
  if(hash === "overview" || hash === "stats"){
    try{ setActive(hash); render(); }catch(e){ return ""; }   // setActive 内含持久化；render 让目标视图真正上屏
    return hash;
  }
  if(hash === "settings"){
    try{ openDrawer(); }catch(e){ return ""; }
    return hash;
  }
  return "";
}

/* ---------- Prism 视觉批②：expandFlip（右栏行 → #overlay 真实记录详情） ----------
 * 原型 CSS 176-195 / JS 648-659 的 FLIP 思路：从触发行 rect 起量，在 #overlay 内放大为详情，
 * 关闭时沿同一 rect 收回。内容只读真实数据源（getActiveTasks / getSessions / mcpServers），
 * 不搬运原型 ICONS / MODDESC / 演示卡片。既有主点击语义保持不动（任务行仍编辑、会话行仍切换），
 * 详情入口是行内新增的「详情」按钮（MCP 行本身没有主点击，整行即入口）。 */
function _prismDetailTime(v){
  if(!v) return "";
  const d = new Date(v);
  if(isNaN(d.getTime())) return "";
  const p = function(n){ return ("0" + n).slice(-2); };
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
/* sanitizeHtml 会剥掉数字单引号实体（&#39;），详情一律用 &apos; 保住撇号。 */
function _prismEsc(v){ return esc(v).replace(/&#39;/g, "&apos;"); }
function _prismDetailRow(label, value){
  const v = String(value === null || value === undefined ? "" : value).trim();
  if(!v) return "";
  return '<div class="prism-detail-kv"><span class="prism-detail-k">' + _prismEsc(label)
    + '</span><span class="prism-detail-v">' + _prismEsc(v) + "</span></div>";
}
/* MCP URL 可能夹带 userinfo 或 ?token/apiKey=…；详情一屏可截，渲染前脱敏。 */
function _prismRedactUrl(raw){
  const s = String(raw || "");
  try{
    const u = new URL(s);
    if(u.username) u.username = "***";
    if(u.password) u.password = "***";
    Array.from(u.searchParams.keys()).forEach(function(k){
      if(/token|key|secret|sig|auth|pass/i.test(k)) u.searchParams.set(k, "***");
    });
    if(u.hash) u.hash = u.hash.replace(/([#&](?:[^=&]*(?:token|key|secret|sig|auth|pass)[^=&]*)=)[^&]*/gi, "$1***");
    return u.toString();
  }catch(_e){
    return s.replace(/([?&][^=&]*(?:token|key|secret|sig|auth|pass)[^=&]*=)[^&#]*/gi, "$1***");
  }
}
function _prismDetailData(kind, id){
  id = String(id || "");
  if(!id) return null;
  if(kind === "task"){
    const task = (typeof getActiveTasks === "function" ? getActiveTasks() : []).filter(function(x){ return x && x.id === id; })[0];
    if(!task) return null;
    const scene = (typeof SCENARIOS !== "undefined" && SCENARIOS[task.sc]) ? SCENARIOS[task.sc].name : (task.sc || "");
    const stMap = { todo:t("kanban.todo", "待办"), doing:t("kanban.doing", "进行中"), done:t("kanban.done", "已完成") };
    const title = task.title || t("common.unnamed", "未命名");
    const rows = _prismDetailRow(t("field.scenarioName", "场景名称"), scene)
      + _prismDetailRow(t("field.status", "状态"), stMap[task.status] || task.status)
      + _prismDetailRow(t("field.dueDate", "截止日期"), task.due)
      + _prismDetailRow(t("task.priority", "优先级"), task.priority)
      + _prismDetailRow(t("field.tagsCommaSep", "标签"), (task.tags || []).join("、"))
      + _prismDetailRow(t("field.createdAt", "创建日期"), _prismDetailTime(task.created));
    const note = task.note ? '<p class="prism-detail-note">' + _prismEsc(task.note) + "</p>" : "";
    return { title: title, html: '<span class="prism-detail-chip">' + _prismEsc(t("rail.ai.kind.task", "任务")) + "</span>"
      + "<h3>" + _prismEsc(title) + "</h3>" + rows + note };
  }
  if(kind === "session"){
    const s = (typeof getSessions === "function" ? getSessions() : []).filter(function(x){ return x && x.id === id; })[0];
    if(!s) return null;
    const scene = s.sc ? ((typeof SCENARIOS !== "undefined" && SCENARIOS[s.sc]) ? SCENARIOS[s.sc].name : s.sc) : t("common.none", "无");
    const title = s.title || t("sess.new", "新会话");
    /* 复用既有 dock.unitMsgs（" 条 · " / " msgs · "），去掉尾部分隔符后作为量词，避免新增 i18n 键。 */
    const unit = String(t("dock.unitMsgs", " 条 · ")).replace(/[·\s]+$/, "").trim();
    const rows = _prismDetailRow(t("field.scenarioName", "场景名称"), scene)
      + _prismDetailRow(t("dock.sessions", "会话"), ((s.msgs || []).length + " " + unit))
      + _prismDetailRow(t("field.createdAt", "创建日期"), _prismDetailTime(s.createdAt))
      + _prismDetailRow(t("field.time", "时间"), _prismDetailTime(s.updatedAt));
    return { title: title, html: '<span class="prism-detail-chip">' + _prismEsc(t("dock.sessions", "会话")) + "</span>"
      + "<h3>" + _prismEsc(title) + "</h3>" + rows };
  }
  if(kind === "mcp"){
    let s = null;
    try{ s = (typeof mcpServers === "function" ? mcpServers() : []).filter(function(x){ return x && x.name === id; })[0]; }
    catch(_e){ return null; }
    if(!s) return null;
    const auth = s.authType === "bearer" ? "Bearer"
      : (s.authType === "header" ? (t("mcp.authHeaderMode", "自定义头") + (s.authHeader ? " · " + s.authHeader : "")) : t("mcp.authNone", "无认证"));
    const title = s.name || "MCP";
    const rows = _prismDetailRow("url", _prismRedactUrl(s.url))
      + _prismDetailRow(t("mcp.authType", "认证方式"), auth)
      + _prismDetailRow("allow", (s.allow || []).join("、") || t("common.none", "无"));
    return { title: title, html: '<span class="prism-detail-chip">' + _prismEsc(t("dock.mcp", "MCP")) + "</span>"
      + "<h3>" + _prismEsc(title) + "</h3>" + rows };
  }
  return null;
}
function _prismDetailTargetRect(){
  const vw = Math.max(320, window.innerWidth || 1024);
  const vh = Math.max(320, window.innerHeight || 768);
  const w = Math.min(520, vw - 32);
  const h = Math.min(560, vh - 64);
  return { top: Math.max(16, Math.round((vh - h) / 2)), left: Math.max(16, Math.round((vw - w) / 2)), width: Math.round(w), height: Math.round(h) };
}
function _prismApplyRect(el, r){
  el.style.top = Math.round(r.top) + "px";
  el.style.left = Math.round(r.left) + "px";
  el.style.width = Math.round(r.width) + "px";
  el.style.height = Math.round(r.height) + "px";
}
let _prismDetailEl = null;
let _prismDetailFrom = null;
let _prismOverlayWasShown = false;
let _prismClosing = false;
let _prismClosingEl = null;
let _prismCloseTimer = null;
let _prismCloseSeq = 0;
function _prismCloseDetail(immediate){
  const d = _prismDetailEl;
  if(!d) return false;
  const ov = $("#overlay");
  const closeToken = ++_prismCloseSeq;
  _prismClosing = true;
  _prismClosingEl = d;
  _prismDetailEl = null;
  if(typeof d._releaseTrap === "function"){ try{ d._releaseTrap(); }catch(_e){ /* 陷阱释放失败不阻塞关闭 */ } }
  const done = function(){
    if(closeToken === _prismCloseSeq) _prismClosing = false;
    if(_prismClosingEl === d) _prismClosingEl = null;
    if(_prismCloseTimer){ clearTimeout(_prismCloseTimer); _prismCloseTimer = null; }
    if(d.parentNode) d.remove();
    if(!_prismDetailEl && ov){
      ov.classList.remove("prism-flip-open");
      if(!_prismOverlayWasShown) ov.classList.remove("show");
    }
  };
  if(immediate || _prismMotionOff() || !_prismDetailFrom){
    done();
  }else{
    d.classList.remove("open");
    _prismApplyRect(d, _prismDetailFrom);
    _prismCloseTimer = setTimeout(done, 380);
  }
  _prismDetailFrom = null;
  return true;
}
function _prismOpenDetail(kind, id, sourceEl){
  const data = _prismDetailData(kind, id);
  if(!data) return false;
  const hadSeq = !!(_prismDetailEl || _prismClosing);
  const priorOwner = _prismOverlayWasShown;
  if(_prismClosing){
    /* 关闭动画中重开：取消旧序列，owner 从旧详情序列继承（不能把收回动画期间的 show 当外部遮罩）。 */
    _prismCloseSeq++;
    _prismClosing = false;
    if(_prismCloseTimer){ clearTimeout(_prismCloseTimer); _prismCloseTimer = null; }
    if(_prismClosingEl && _prismClosingEl.parentNode) _prismClosingEl.remove();
    _prismClosingEl = null;
  }
  if(_prismDetailEl) _prismCloseDetail(true);
  const ov = $("#overlay");
  if(!ov) return false;
  _prismOverlayWasShown = hadSeq ? priorOwner : ov.classList.contains("show");
  if(hadSeq){ if(priorOwner) ov.classList.add("show"); else ov.classList.remove("show"); }
  const d = document.createElement("div");
  d.className = "prism-detail";
  d.setAttribute("role", "dialog");
  d.setAttribute("aria-modal", "true");
  d.setAttribute("aria-label", data.title);
  d.setAttribute("tabindex", "-1");
  d.innerHTML = sanitizeHtml('<button type="button" class="prism-detail-close" id="prismDetailClose" aria-label="'
    + _prismEsc(t("common.close", "关闭")) + '">' + UI_ICONS.close + "</button>"
    + '<div class="prism-detail-in" tabindex="0" role="region">' + data.html + "</div>");
  const detailIn = d.querySelector(".prism-detail-in");
  if(detailIn) detailIn.setAttribute("aria-label", t("p5.evDesc", "详情"));
  /* 详情内部点击不再冒泡到 #overlay（否则会顺手触发 #overlay.onclick=closeDrawer）。 */
  d.addEventListener("click", function(e){ e.stopPropagation(); });
  ov.appendChild(d);
  ov.classList.add("show", "prism-flip-open");
  _prismDetailEl = d;
  const rect = (sourceEl && typeof sourceEl.getBoundingClientRect === "function") ? sourceEl.getBoundingClientRect() : null;
  const from = (rect && rect.width > 0 && rect.height > 0)
    ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null;
  _prismDetailFrom = from;
  const closeBtn = $("#prismDetailClose");
  if(closeBtn) closeBtn.onclick = function(){ _prismCloseDetail(); };
  if(typeof trapFocus === "function"){
    try{ d._releaseTrap = trapFocus(d); }catch(_e){ /* 焦点陷阱不可用时仍可 Esc/点关闭 */ }
  }
  if(from && !_prismMotionOff()){
    _prismApplyRect(d, from);
    void d.offsetWidth;                       // 先落起始几何，下一帧才能过渡到目标 rect
    requestAnimationFrame(function(){
      if(_prismDetailEl !== d) return;        // 打开/关闭同一拍发生时不再把已关的详情推回目标位
      d.classList.add("open");
      _prismApplyRect(d, _prismDetailTargetRect());
    });
  }else{
    _prismApplyRect(d, _prismDetailTargetRect());
    d.classList.add("open");
  }
  return true;
}
function _prismDetailFromTrigger(el){
  if(!el) return false;
  const kind = el.getAttribute("data-rail-detail-kind") || "";
  let id = el.getAttribute("data-rail-detail-id") || "";
  try{ id = decodeURIComponent(id); }catch(_e){ /* 兼容旧的非编码 id */ }
  const row = (el.closest && el.closest(".rail-item, .task-rail-item, .adock-row")) || el;
  return _prismOpenDetail(kind, id, row);
}
/* 只接右栏受控入口：kind 白名单 + 容器限定，防任意 data-* 元素劫持点击。 */
function _prismDetailTrigger(target){
  const el = target && target.closest ? target.closest("[data-rail-detail-kind]") : null;
  if(!el || !el.closest("#taskRail, #agentDock")) return null;
  const kind = el.getAttribute("data-rail-detail-kind") || "";
  if(kind !== "task" && kind !== "session" && kind !== "mcp") return null;
  return el;
}
function _prismBindDetail(){
  if(typeof window !== "undefined" && window._prismDetailBound) return;
  /* 捕获阶段先接管：任务行/会话行在冒泡阶段有既有主点击（编辑/切换），详情按钮必须提前结束传播。
     只有详情确实打开才停止传播；打不开时让原点击照常走。 */
  document.addEventListener("click", function(e){
    const el = _prismDetailTrigger(e.target);
    if(!el) return;
    if(_prismDetailFromTrigger(el)) e.stopPropagation();
  }, true);
  document.addEventListener("keydown", function(e){
    if(e.key === "Escape" && (_prismDetailEl || _prismClosing)){
      /* 详情是当前最上层浮层：Esc 只关它，别再让同一按键去收 Composer/抽屉。
         必须用捕获阶段：ui-hotkeys / ai-retry 的 Esc 监听更早注册且走冒泡，晚注册的冒泡监听拦不住。 */
      e.preventDefault();
      e.stopImmediatePropagation();
      if(_prismDetailEl) _prismCloseDetail();
      return;
    }
    if(e.key !== "Enter" && e.key !== " ") return;
    const el = _prismDetailTrigger(e.target);
    if(!el || el.tagName === "BUTTON") return; // 原生按钮的 Enter/Space 交给 click 通路，避免双开
    if(_prismDetailFromTrigger(el)){
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  const ov = $("#overlay");
  if(ov){
    /* 详情开着时点遮罩只关详情：捕获阶段截住，别让 #overlay.onclick=closeDrawer 顺手关设置页。 */
    ov.addEventListener("click", function(e){
      if(e.target !== ov || (!_prismDetailEl && !_prismClosing)) return;
      e.stopImmediatePropagation();
      _prismCloseDetail();
    }, true);
  }
  /* 全部监听挂成功后才置守卫：中途抛错时 startup 里的下一次调用还能重试。 */
  if(typeof window !== "undefined") window._prismDetailBound = true;
}
/* 详情委托在脚本加载时就接线（不依赖 async startup 完成）；幂等，startup 里的调用只会命中守卫。 */
try{ _prismBindDetail(); }catch(_e){ /* 事件接线失败不阻塞后续启动 */ }
/* ---------- Prism 视觉批②：Composer 随行高 autogrow（原型 JS 751-756：44 → 200 封顶） ----------
 * 只作用展开态：折叠的工作坞不写高度（输入行显隐沿用既有 CSS 通则，本函数不碰 display）。
 * 代码模式 / chatHome 中 #chatPanel 虽带 .collapsed，但 CSS 让输入行常驻，按展开态处理。 */
function _prismComposerExpanded(){
  const panel = $("#chatPanel");
  if(!panel) return true;
  if(!panel.classList.contains("collapsed")) return true;
  const body = document.querySelector(".body");
  return !!(body && (body.classList.contains("code-mode") || body.classList.contains("chat-home")));
}
function _prismBindComposerAutogrow(){
  const ta = $("#chatTextInput");
  if(!ta || ta._prismAutogrowBound) return;
  ta._prismAutogrowBound = true;
  const fit = function(){
    if(!_prismComposerExpanded()){ ta.style.height = ""; return; }
    ta.style.height = "auto";
    ta.style.height = Math.max(44, Math.min(ta.scrollHeight || 0, 200)) + "px";
  };
  ta.addEventListener("input", fit);
  /* 折叠/展开在同一次点击里改类，放到下一拍再按最终态收敛高度。 */
  document.addEventListener("click", function(e){
    if(e.target && e.target.closest && e.target.closest("#chatPanelCollapse")) setTimeout(fit, 0);
  });
  fit();
}

(async function startup(){
  try{ await initCrypto(); }catch(e){ /* 降级明文，不阻塞启动 —— 控制流不变，但**必须留痕**：加密不可用 = 此后写入的是明文，而用户会以为数据受设备密钥保护。这是安全面的静默降级，属 R-2 最该上报的一类。 */ try{ if(typeof pushDiag==="function") pushDiag("warn","启动时 initCrypto 失败，将以明文运行: "+((e&&e.message)||e),{where:"startup"}); }catch(_){} }
  /* v3.7.66：飞书 / 钉钉凭据策略改为「仅会话内存、绝不落盘」——
     历史版本可能已把 appSecret / accessSecret（甚至当时不算敏感字段的 appId / accessKey）
     写进 wb_integration_providers，启动时一次性抹掉。放在 initCrypto 之后是因为
     _intSaveProviders 的密封链要用设备密钥。 */
  try{ if(typeof _notifyScrubPersisted === "function") _notifyScrubPersisted(); }catch(e){ /* 清不动也不能挡住启动 */ }
  /* v3.7.71：OAuth2 回调调用已随 v1.14 移除 oauth2 模块一并清掉 —— 此前每此启动调一个
     永远 resolve 的空 stub（data-idb.js），是「看起来在接线」的零开销死码。 */  // 架构项①：IndexedDB 持久镜像——启动时把 localStorage 用户数据镜像到 IDB（异步，不阻塞；仅镜像不自动恢复，恢复入口在设置页）
  initIdb().catch(() => {});
  cleanupRecycle(); // T2：启动时按策略清理回收站超期任务（off 时不动作）
  // v1.9.7 修复：恢复上次主题。setTheme 路径（aurora/sepia/elegant/matrix/自定义）持久化于 localStorage.theme，
  // 原 boot 只调 applyTheme()（读 cfg.theme）会把特殊主题冲回亮/暗——重启后高对比度/护眼丢失。
  // 统一路由：特殊主题走 setTheme 复原；light/dark/system 走 applyTheme（system 保留跟随系统）。
  const _savedTheme = (typeof getCurrentTheme === "function") ? getCurrentTheme() : null;
  if(_savedTheme && _savedTheme !== "light" && _savedTheme !== "dark" && _savedTheme !== "system"){
    try{ setTheme(_savedTheme); }catch(e){ applyTheme(); }
  }else{
    applyTheme();
  }
  setupSideToggle(); // 侧边栏折叠按钮事件委托 + 恢复持久化折叠状态
  setupSideMenu();   // v2.1.0：侧栏两级菜单点击分发（事件委托，跨 renderSide 重渲染有效）
  setupMobNav();     // v2.1.0：移动端底栏 + 底部抽屉事件（委托绑定，幂等）
  /* v3.7.116：刷新恢复提示 —— 上次未完成的自主执行（v3.7.116 前它只在内存，刷新即丢）。
     放在启动尾段、DOM 就绪之后；迟 1.2s 弹（避开启动瞬时的 toast 竞争），只提示一次。
     真正的续跑在聊天里发「继续执行」（onChatSubmit 拦截）或命令面板「>」触发同一提示。 */
  try{
    if(typeof agentRunPending === "function" && agentRunPending()){
      setTimeout(function(){ try{ toast(agentRunNotice(), "warn"); }catch(_e){} }, 1200);
    }
  }catch(_e){ /* 提示失败不影响启动 */ }
  // v1.10.0b：正文顶部消息通知栏展开/收起（默认收起，点击预览/下拉按钮可展开前 3 条 + footer）
  try{ if(typeof initTodoBar === "function") initTodoBar(); }catch(_){ }
  // v1.10.0：应用 popover 三模态的关闭按钮 + 初始恢复用户偏好（指针特效/萌宠）
  try{
    const _bw1 = $("#btnWeatherClose"); if(_bw1) _bw1.onclick = function(){ if(typeof closeWeatherModal === "function") closeWeatherModal(); };
    const _bw2 = $("#btnAlarmClose"); if(_bw2) _bw2.onclick = function(){ if(typeof closeAlarmModal === "function") closeAlarmModal(); };
    const _bw3 = $("#btnPetClose"); if(_bw3) _bw3.onclick = function(){ if(typeof closePetModal === "function") closePetModal(); };
    if(typeof initPointerFxFromPref === "function") initPointerFxFromPref();
    if(typeof initPetFromPref === "function") initPetFromPref();
    if(typeof initPetRhythmFromPref === "function") initPetRhythmFromPref();   // v3.7.83 节奏档控件绑定+回填
  }catch(_){ }
  try{ bindChatPanel(); }catch(e){ pushDiag("error","bindChatPanel init: "+(e&&e.message||e),{where:"bindChatPanel"}); } // 右侧 AI 聊天面板事件绑定（三栏布局第三栏，静态 HTML 一次性绑定）
  /* Prism 视觉批②：cardFx 标记（静态设置卡在启动时补；右栏节卡由 renderTaskRail 标记）、
     行详情事件、Composer autogrow。均幂等；逐项隔离失败，避免一处抛错跳过后续 render。 */
  try{ _prismBindDetail(); }catch(e){ try{ pushDiag("error","prism detail bind: "+((e&&e.message)||e),{where:"startup"}); }catch(_e){} }
  try{ _prismBindComposerAutogrow(); }catch(e){ try{ pushDiag("error","prism composer bind: "+((e&&e.message)||e),{where:"startup"}); }catch(_e){} }
  try{ _prismMarkCards(); }catch(e){ try{ pushDiag("warn","prism card mark: "+((e&&e.message)||e),{where:"startup"}); }catch(_e){} }
  // v2.0：会话管理弹窗绑定 + 聊天面板头部「会话」入口
  try{
    bindSessionModal();
    const _sessBtn = $("#chatSessionBtn"); if(_sessBtn) _sessBtn.onclick = function(){ if(typeof openSessionModal === "function") openSessionModal(); };
  }catch(e){ pushDiag("error","sessionModal init: "+(e&&e.message||e),{where:"sessionModal"}); }
  try{ setupModalA11yBase(); }catch(e){ pushDiag("error","modalA11y init: "+(e&&e.message||e),{where:"modalA11y"}); } // P0② 模态框统一 Esc/遮罩/焦点陷阱基座
  setupRipple(); // T4.3 底部导航点击涟漪效果（事件委托）
  setupMobileGestures(); // T4.3 移动端手势：左滑下一个/右滑上一个/右滑左边缘打开侧边栏（仅移动端启用）
  applyLandscapeFold(); // T4.3 移动端横屏自动折叠侧边栏
  // T4.3 横屏/竖屏切换时重新检测折叠状态
  // v1.4-B 性能优化：resize 加 200ms 防抖，避免拖拽窗口时频繁重算
  if(typeof window !== "undefined"){
    const _resizeDebounced = debounce(applyLandscapeFold, 200);
    window.addEventListener("resize", _resizeDebounced);
    window.addEventListener("orientationchange", applyLandscapeFold); // orientationchange 无需防抖（低频）
  }
  // B4：首次启动引导（不阻塞主题；引导完成或不需要时走正常流程）
  /* v3.7.65：主界面恒渲染，引导改为 modal 叠加。旧写法两个分支互斥 —— 命中引导时 render()/checkCount()
     根本不执行，用户在走完三步之前看到的是一片空白主页；关掉页面还不会写 onboarded，下次重来。
     dailyDigest 仍只在「无需引导」或引导结束时触发（_finishOnboarding 内会调用），行为与原意一致。 */
  render();
  checkCount();
  if(needsOnboarding()){
    renderOnboarding();
  }else{
    dailyDigest();
  }
  /* v3.7.66：manifest shortcuts（./#overview / ./#stats / ./#settings）的 hash → 视图接线。
     必须排在 render 之后 —— render() 会把设置抽屉收回主视图（src/render-entry.js:52-58 的
     _moveDrawerHome + classList.remove("open") + uiView="main"），先接线再 render 等于把
     #settings 的跳转当场抹掉（实测就是这样红了一条用例才看出来）。 */
  applyStartHash();
  scheduleAutoBackup(); // 启动即留一份基线快照，确保 recover 始终有可还原点
  // T3.4 启动通知调度器：仅生产环境启动（jsdom 测试环境跳过，避免 setInterval 阻塞测试进程）
  if(getNotifyEnabled() && typeof navigator !== "undefined" && !/jsdom/i.test(navigator.userAgent)){
    startNotifyScheduler();
  }
})().catch(function(e){
  /* v3.7.119：给这个「加载即启动」的 async IIFE 挂最外层兜底。它是启动链的终点，
     没有任何调用方来接它的拒绝 —— 一旦内部抛出就升级为 unhandled rejection：
     浏览器里只是一行报错，vitest 里却会被记成 "Vitest caught 1 unhandled error"，
     于是出现「用例全绿、job exit 1」这种很难读的红（CI windows 腿的历史 flaky 就是它）。
     applyTheme 内部已在 v3.7.113 补了 document 销毁的防御，但下面还有几十处 DOM 初始化，
     任何一处将来写法不谨慎都会重演同一种红，所以在最外层统一收口。
     只留痕、不重抛：startup 是「尽力而为」的初始化序列，走到这里能排的都已排完，
     单项失败不该让整个进程判红。 */
  if(typeof console !== "undefined" && console.error) console.error("startup:", (e && e.message) || e);
});

/* ---------- v1.8.3 性能优化：重模块懒初始化入口 ----------
 * 历史上此处列出 53-ai-deep 与 54~58、65~70 等重模块。其中 58/65~70 已在更早版本
 * 按 product-scope 纪律移除；54-离线AI / 55-ML预测 / 56-智能排期 / 57-情绪分析
 * 四个无出口沉睡框架已于 v3.7.58 整体移除（见 ui-ge-integrations.js 的 v3.7.58 墓碑注释）。
 * 现存的自动初始化重模块仅剩：
 *   - 53-ai-deep        (AI 深度增强：Agent 自主执行 / RAG / 代码审查)
 *
 * initHeavyModules() 提供用 idleWrap 包装的延迟初始化入口，供将来把上述模块
 * 改造为显式初始化时使用。当前为预留，不改变现有自动初始化行为。
 */
function initHeavyModules(){
  /* heavyInits: 将来可在此添加重模块的显式 init 函数 */
  const heavyInits = [];
  for(let i = 0; i < heavyInits.length; i++){
    /* idleWrap 把每个 init 调度到浏览器空闲时执行，避免阻塞首屏交互 */
    idleWrap(heavyInits[i])();
  }
}
// P1-e 全局异常捕获：未捕获错误 / 未处理 Promise 拒绝统一入诊断缓冲（Key 已被 _scrub 脱敏）+ toast 提示
if (typeof window !== "undefined") {
  window.addEventListener("error", function(ev){
    const m = (ev && ev.error && ev.error.message) || (ev && ev.message) || "unknown";
    pushDiag("error", m, { where: "global", src: ev && ev.filename });
    try{ toast(t("msg.error","发生错误：")+m, "error"); }catch(e2){ /* toast 不可用时静默降级 */ }
    // 不阻止默认行为，让错误也出现在控制台
  });
  window.addEventListener("unhandledrejection", function(ev){
    const m = (ev && ev.reason && (ev.reason.message || ev.reason)) || "unknown";
    pushDiag("error", m, { where: "unhandledrejection" });
    try{ toast(t("msg.asyncError","异步错误：")+m, "error"); }catch(e2){ /* toast 不可用时静默降级 */ }
  });
}
// 页面关闭/刷新前再补一份快照，覆盖启动后未触发写操作的场景
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", snapshotAutoBackup);
  // v1.11.1 [L3]：IDB 镜像为去抖批量落盘，极端关闭场景会缺最后一批写入——
  // pagehide / visibilitychange(hidden) 时立即冲刷镜像队列（best-effort：至少让事务进入提交）
  window.addEventListener("pagehide", function(){ try{ idbFlushQueue().catch(function(){}); }catch(e){ /* noop */ } });
  document.addEventListener("visibilitychange", function(){
    if (document.visibilityState === "hidden"){ try{ idbFlushQueue().catch(function(){}); }catch(e){ /* noop */ } }
  });
}

// ===== Bootstrap (测试导出·__test) =====
// 门控：仅本地/测试上下文挂载约 100 个内部函数，线上（https 正式域名）不暴露内部 API。
// 命中条件：file://（Edge/Electron 本地形态）、localhost/127.0.0.1（本地服务 + jsdom 测试）、URL 显式带 __test=1。
/* __TEST_GATE__：测试钩子挂载门控（安全收紧 v1.8.9+）
 * file:// 已移除——本地双击打开（最终用户最常见形态）不再挂载测试钩子，
 * 避免 devtools 可访问内部函数/数据。测试与调试入口收敛为：
 *   · localhost / 127.0.0.1（vitest/jsdom 与本地服务模式）
 *   · 任意环境显式追加 ?__test=1（开发者自查）
 */
var __TEST_GATE__ = (function(){
  try{
    if(typeof location === "undefined") return false;
    if(location.hostname === "localhost" || location.hostname === "127.0.0.1") return true;
    return /[?&]__test=1/.test(location.search || "");
  }catch(e){ return false; }
})();
/* 2026-10-20 P1-4：高频只读浮层的键盘可达性（报表 / 日历 / 甘特 / 仪表盘 / 天气 / 萌宠）。
   - Esc 关闭最上层已打开的浮层（走它自己的关闭按钮，复用既有清理逻辑）；
   - Tab 在浮层内循环（焦点不会跑到背后页面）。
   只处理这六个已知安全的浮层；带未保存表单的弹窗不在此列，避免误关丢输入。 */
(function setupModalKeyboardA11y(){
  const MODALS = [
    ["reportModal", "btnReportClose"],
    ["calendarModal", "btnCalendarClose"],
    ["ganttModal", "btnGanttClose"],
    ["dashboardModal", "btnDashboardClose"],
    ["weatherModal", "btnWeatherClose"],
    ["petModal", "btnPetClose"]
  ];
  const focusables = function(el){
    return Array.prototype.slice.call(el.querySelectorAll(
      'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
    )).filter(function(n){ return !n.hasAttribute("hidden") && n.getAttribute("aria-hidden") !== "true"; });
  };
  document.addEventListener("keydown", function(e){
    let open = null, closeId = null;
    for(let i = 0; i < MODALS.length; i++){
      const m = document.getElementById(MODALS[i][0]);
      if(m && m.classList.contains("show")){ open = m; closeId = MODALS[i][1]; break; }
    }
    if(!open) return;
    if(e.key === "Escape"){
      const btn = closeId ? document.getElementById(closeId) : null;
      if(btn){ btn.click(); } else { open.classList.remove("show"); }
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if(e.key === "Tab"){
      const list = focusables(open);
      if(!list.length) return;
      const first = list[0], last = list[list.length - 1];
      const a = document.activeElement;
      if(!open.contains(a)){ e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if(!e.shiftKey && a === last){ e.preventDefault(); first.focus(); }
      else if(e.shiftKey && a === first){ e.preventDefault(); last.focus(); }
    }
  });
})();
/* v3.7.78：桥对象在本块先行建空（真正的键由最后一个块的 Object.assign 汇入）——
   中间块（如 ui-ge-api）的守卫式 Object.assign(window.__test,…) 依赖它已存在。 */
if (typeof window !== "undefined" && __TEST_GATE__) { window.__test = {}; }
/* v3.7.78 解耦：测试导出桥（原 window.__test 巨型对象字面量）已迁至最后一个块
   ui-ge-integrations 的尾部 —— 桥里数百个裸标识符来自所有块，放在最后使全部引用变为
   正向（此前在中间块，是 UI 簇 7 条同层逆层对的主源）。__TEST_GATE__ 变量本体留在
   本块原位（dsEnhance 等启动期读 window.__TEST_GATE__ 的时序不能变）。 */
