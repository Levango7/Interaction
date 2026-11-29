// ===== UI Layer (交互层·主题与通知) =====
/* ---------- 主题 / 通知 ---------- */
/* T4：主题三态（light / dark / system）。system 跟随 prefers-color-scheme 实时切换；
   旧值 light/dark 行为不变；theme 未定义时默认 system（新用户首启即跟随系统）。 */
let _mqlListenerInstalled = false;
function _systemPrefersDark(){
  try{ return !!(typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches); }
  catch(e){ return false; } // matchMedia 不可用（jsdom/旧浏览器）：回退亮色
}
function applyTheme(){
  const cfg=getCfg();
  const pref = cfg.theme || "system";
  /* v3.7.113：document 已销毁时直接返回。startup() 里 applyTheme 排在 await initCrypto()
     之后 —— 若这期间窗口被关掉（测试 teardown / 用户关标签页），这里读到 undefined document
     抛 TypeError（CI 实测把它报成 Unhandled Rejection 判红：143 文件/1636 例全过、红在这一行）。
     无 DOM 时本函数无事可做，提前返回即正确语义，不是掩盖。 */
  const el = (typeof document !== "undefined" && document) ? document.documentElement : null;
  if(!el) return;
  el.removeAttribute("data-theme");
  let th;
  if(pref==="dark") th="dark";
  else if(pref==="light") th="light";
  else if(pref==="sepia") th="sepia";
  else if(pref==="elegant") th="elegant";
  else if(pref==="aurora") th="aurora";
  else if(pref==="matrix") th="matrix";
  else if(pref==="forest") th="forest";
  else if(pref==="ocean") th="ocean";
  else if(pref==="mist") th="mist";
  else if(pref==="ink") th="ink";   // v3.7.25 黑金
  else th = _systemPrefersDark() ? "dark" : "light";
  if(th!=="light") el.setAttribute("data-theme", th);
  // 更新主题按钮：图标 + 当前主题名（亮色/暗色/跟随）；暗色显示太阳（提示可切到亮色），亮色/跟随显示月亮
  const btnTheme = document.getElementById("btnTheme");
  if(btnTheme){
    const labelMap = { light:t("theme.label.light", "亮色"), dark:t("theme.label.dark", "暗色"), system:t("theme.label.system", "跟随") };
    const label = labelMap[pref] || t("theme.label.light", "亮色");
    const icon = (th === "dark" ? (UI_ICONS.sun || "") : (UI_ICONS.theme || "")).replace("<svg", "<svg aria-hidden=\"true\"");
    btnTheme.innerHTML = sanitizeHtml(icon + '<span class="lbl">'+ label +'</span>');
  }
  // system 模式：注册一次系统主题变化监听（幂等，多次 applyTheme 不重复注册）
  if(pref==="system" && !_mqlListenerInstalled){
    try{
      if(typeof window.matchMedia === "function"){
        const mql = window.matchMedia("(prefers-color-scheme: dark)");
        const onChange = ()=>{ const c=getCfg(); if((c.theme||"system")==="system") applyTheme(); };
        if(typeof mql.addEventListener === "function") mql.addEventListener("change", onChange);
        else if(typeof mql.addListener === "function") mql.addListener(onChange); // Safari <14 兼容
        _mqlListenerInstalled = true;
      }
    }catch(e){ /* matchMedia 异常：保持当前主题 */ }
  }
  /* accent 四变体 / 动效开关：与主题同批应用（幂等，多次 applyTheme 不重复注册监听、不抖动） */
  applyAccent();
  applyMotion();
}
/* 2026-10-20 P1-3：默认只暴露 亮/暗/跟随系统；8 套实验主题用 option[hidden] 收起。
   当前选中的若是实验主题（老用户/导入恢复），自动勾上"显示实验主题"并让该 option 可见，
   避免下拉显示空白（v3.6.3 mist 那种"选了又没了"的观感问题不重演）。 */
function syncThemeLabOption(){
  const sel=$("#cfgTheme"); if(!sel) return;
  const chk=$("#cfgThemeShowLab");
  const cur=sel.value;
  const curOpt=Array.from(sel.options).find(function(o){ return o.value===cur; });
  if(chk && curOpt && curOpt.hasAttribute("data-lab") && !chk.checked) chk.checked=true;
  const show=!!(chk && chk.checked);
  Array.from(sel.options).forEach(function(o){
    if(!o.hasAttribute("data-lab")) return;
    if(show || o.value===cur) o.removeAttribute("hidden"); else o.setAttribute("hidden","");
  });
}
async function toggleTheme(){
  const cfg=getCfg(); const cur=document.documentElement.getAttribute("data-theme");
  const next = cur==="dark"?"light":"dark";
  cfg.theme=next; try{ await persistCfg(cfg); }catch(e){ save(PREFIX+"cfg", cfg); } applyTheme();
  const sel=$("#cfgTheme"); if(sel) sel.value=next;
  try{ syncThemeLabOption(); }catch(e){ /* 下拉不存在时忽略 */ }
  toast(next==="dark"?t("theme.switch.dark", "已切换为暗色主题"):t("theme.switch.light", "已切换为亮色主题"), "ok");
}
/* ---------- accent 四变体 / 动效开关（Prism 视觉·批①材质主题层，2026-11-28） ----------
   持久化走专用登记键 PREFIX+"accent" / PREFIX+"motion"（DATA_KEY_REGISTRY 纪律，禁裸 localStorage、
   禁塞 cfg blob）；回执（toast）一律在 save() 落盘之后才弹。
   applyAccent：documentElement 打 [data-accent]（层叠在十主题令牌之后，同特异性源序后者胜）；
   applyMotion：移植原型三层纪律 —— CSS 全局覆盖（body.reduce-motion *）+ body 类 + OS 媒体查询保留不动。 */
var ACCENT_VARIANTS = ["amber","sky","celadon","rose"];
function applyAccent(){
  var el = (typeof document !== "undefined" && document) ? document.documentElement : null;
  if(!el) return;
  var v = load(PREFIX + "accent", "");
  if(ACCENT_VARIANTS.indexOf(v) >= 0) el.setAttribute("data-accent", v);
  else el.removeAttribute("data-accent");
  const sel = $("#cfgAccent");
  if(sel) sel.value = ACCENT_VARIANTS.indexOf(v) >= 0 ? v : "";
}
function applyMotion(){
  const on = load(PREFIX + "motion", true);
  const reduce = on === false;
  if(typeof document !== "undefined" && document.body) document.body.classList.toggle("reduce-motion", reduce);
  const chk = $("#cfgMotion");
  if(chk) chk.checked = !reduce;
}
var _lookControlsBound = false;
function bindLookControls(){
  if(_lookControlsBound) return; // 面板重渲染/重复调用不叠加 listener
  _lookControlsBound = true;
  /* 启动即应用：special theme（aurora/ink/自定义等）走 setTheme() 分支，不经过 applyTheme();
     若只挂在 applyTheme 里，刷新后 data-accent 与 body.reduce-motion 都不会恢复。
     本函数在源码块末尾 eager 调用一次（见下方 bindLookControls()），早于 startup() 的主题路由。 */
  applyAccent();
  applyMotion();
  const sel = $("#cfgAccent");
  if(sel){
    sel.addEventListener("change", function(){
      const v = ACCENT_VARIANTS.indexOf(sel.value) >= 0 ? sel.value : "";
      if(!save(PREFIX + "accent", v)){
        applyAccent(); // save() 已弹错误回执；这里只把控件与已落盘值同步，避免假成功
        return;
      }
      applyAccent();
      toast(t("look.accentSwitched", "主题色已切换（玻璃与光效跟随主色）"), "ok");
    });
  }
  const chk = $("#cfgMotion");
  if(chk){
    chk.addEventListener("change", function(){
      if(!save(PREFIX + "motion", !!chk.checked)){
        applyMotion(); // save() 已弹错误回执；这里只把控件与已落盘值同步
        return;
      }
      applyMotion();
      toast(t(chk.checked ? "look.motionOn" : "look.motionOff", chk.checked ? "动效已开" : "动效已关（保留信息）"), "ok");
    });
  }
}
bindLookControls();
/**
 * 显示 toast 通知（自动消失）；error/danger 用 assertive alert 供读屏立即播报
 * @param {string} msg - 通知文案
 * @param {("ok"|"warn"|"error"|"danger"|string)} [type] - 通知类型
 * @returns {void}
 */
// UI_ICONS：全局图标单一真相源（A-P2-7，FB-1；v2.1.1 去重——所有字典引用此处）。
// 场景图标收编进 SCENARIOS[sc].icon；chrome/状态/空态图标一律在此定义，其他字典按 key 引用。
// 注：TOAST_ICONS 已于 v3.7.12 下移至 core（解耦 S0：它被 core 里的 toast() 使用，
//   留在 UI 层会让核心层反向依赖 UI）；UI_ICONS 亦早于本轮下移，现居 core。

// ===== Bootstrap (配置常量) =====
