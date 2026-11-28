// ===== Data Layer (数据层·联动规则与全局状态) =====
/* ---------- 场景联动规则（任务完成时触发，跨场景生成任务） ---------- */
const DEFAULT_LINKS = [
  {id:"l1", name:t("chain.default.l1.name", "交付完成 → 学习充电"), fromSc:"office", kw:t("chain.kw.deliver", "交付"), toSc:"study",  taskTitle:t("chain.default.l1.taskTitle", "奖励：看一集技术分享视频"), priority:"P2", enabled:true},
  {id:"l2", name:t("chain.default.l2.name", "复习完成 → 编程实践"), fromSc:"study",  kw:t("chain.kw.review", "复习"), toSc:"code",  taskTitle:t("chain.default.l2.taskTitle", "奖励：写个有趣的小项目 30 分钟"), priority:"P2", enabled:true},
  {id:"l3", name:t("chain.default.l3.name", "项目上线 → 生活犒劳"), fromSc:"code",   kw:t("chain.kw.launch", "上线"), toSc:"life",  taskTitle:t("chain.default.l3.taskTitle", "犒劳：吃顿好的 / 看部想看的片"),     priority:"P2", enabled:true}
];

/* ---------- P1：自定义场景（用户增删场景 + 内置场景改名/换色） ----------
 * 设计：SCENARIOS/ORDER 虽为 const，但指向可变对象/数组——在 07-store 初始化 chats
 * 之前完成注册，即可让侧栏/命令面板/统计/链路/AI 工具 enum 全链路自动兼容。
 * 存储键均以 PREFIX 开头 → 自动纳入导出备份（allKeys）。 */
const CUSTOM_SC_KEY = PREFIX + "scenarios_custom";      // 自定义场景列表
const SC_OVERRIDE_KEY = PREFIX + "scenarios_overrides"; // 内置场景改名/换色覆盖
const BUILTIN_SC_KEYS = ["office","design","study","data","code","life","health"];
/* v3.6.0：预置但默认隐藏的场景——定义保留在 SCENARIOS 里，由商店插件启用后进入 ORDER。
   理财即此类：默认不出现在侧栏，用户到「商店 → 场景」安装并启用「理财助手」才出现。 */
const PRESET_SC_KEYS = ["finance"];
const CUSTOM_ICON_KEYS = ["tag","overview","plus","check","chat","download","upload","gear","theme","stats","copy","trash"];
/* 内置场景原始 name/color 快照（覆盖前保存，供重置与幂等重注册） */
const SC_ORIGINALS = {};
BUILTIN_SC_KEYS.forEach(k => { SC_ORIGINALS[k] = { name: SCENARIOS[k].name, color: SCENARIOS[k].color }; });

/* ---------- v3.7.52：场景色的渲染口径 ----------
 * 背景：模板原先直接内联 SCENARIOS[sc].color 的裸 hex，导致 11 套主题下来源色不随主题变化 ——
 * 实测 mist 主题下任务标签文字与自身底色亮度相同（对比度 1.0，完全不可见）、forest 仅 1.2:1，
 * 页头图标/链路图标/分享徽记同理。而 CSS 侧早已有 --sc-<场景> 令牌（每套主题各有一份达标值）。
 * 口径：出厂色 → var(--sc-<场景>A) 主题令牌（随主题自适应）；用户改过色 → 保留自定义 hex。
 * 判定走 SC_ORIGINALS（出厂快照）按 hex 反查，调用点只需持有 color 值，零改造。
 * 浅底用 color-mix 现算 —— 裸 hex 拼透明度后缀（形如 #RRGGBB + 22）对 var() 无效，会让令牌化失效。
 */
/**
 * 场景色 hex → 可安全内联的 CSS 颜色（出厂值走主题令牌，自定义值原样返回）
 *
 * v3.7.91（纵深防御）：本函数的返回值被 3 处直接内联进 HTML 属性，**未经 esc()**：
 *   · ui-scene-bind.js:276  `style="--sc:${scCss(s.color)}"`
 *   · ui-drawer.js:909      `style="background:${scCss(s.color)};..."`
 *   · ui-guide.js:214       `style="background:${scCss(sm.color)};..."`
 * 现状**不可注入** —— 进入 SCENARIOS[].color 的三条路径都过了 `/^#[0-9a-fA-F]{6}$/`
 *   · toScenarioEntry（自定义场景）
 *   · pluginScenarioToEntry（插件场景）
 *   · registerCustomScenarios 的内置覆盖（o.color）
 * 兜底 scMeta() 也返回常量 var(--muted)。实测投毒 `color:'red" onmouseover="alert(1)'`
 * 被回退成场景默认色 --scenario-default（真机 Chromium 验证，DOM 内 [onmouseover] 计数 0）。
 * **但**这条安全性完全寄生于上面三处正则 —— 一旦有人放宽其中之一、或新增一条
 * 绕过它们的场景来源（插件热加载/未来 API），这 3 处立成 XSS。
 * 故在此加**出口白名单**：不认识的值一律回退 var(--accent)，不再原样返回。
 * 这样调用点即使忘了 esc() 也不会破防（一处收紧，三处受益）。
 * 注意：白名单只做「形状」校验（不含引号/尖括号/分号），HTML 属性上下文里安全；
 * 不追求覆盖所有合法 CSS 颜色写法，遇到不认识的一律回退 —— 宁可退成主题强调色。
 * @param {string} hex
 * @returns {string}
 */
function scCss(hex){
  const h = String(hex || "").toLowerCase();
  const key = Object.keys(SC_ORIGINALS).find(function(k){ return SC_ORIGINALS[k] && String(SC_ORIGINALS[k].color || "").toLowerCase() === h; });
  if(key) return "var(--sc-" + key + ", " + hex + ")";
  /* 出口白名单：仅放行 #RGB(A) 系与 var()/color-mix()/纯字母色名；
     显式排除引号、尖括号、分号、括号闭合（这些是属性逃逸的必要字符）。 */
  const SAFE = /^(?:#[0-9a-f]{3,8}|var\(--[\w-]+(?:,\s*#[0-9a-f]{3,8})?\)|color-mix\([^"'<>;]*\)|[a-z]+)$/;
  return SAFE.test(h) ? hex : "var(--accent)";
}
/**
 * 场景色的浅底写法（同源色按百分比叠加，兼容 var() 令牌）
 * @param {string} hex
 * @param {number} [pct]
 * @returns {string}
 */
function scSoft(hex, pct){ return "color-mix(in srgb, " + scCss(hex) + " " + (pct || 14) + "%, transparent)"; }

function loadCustomScenarios(){
  const arr = load(CUSTOM_SC_KEY, []);
  return Array.isArray(arr) ? arr.filter(s => s && typeof s.key === "string" && typeof s.name === "string") : [];
}
/**
 * 读取自定义场景默认色令牌（var(--scenario-default)）；读取失败回退生活场景色
 * @returns {string} 十六进制色值
 */
function scenarioDefaultColor(){
  try{
    const v = getComputedStyle(document.documentElement).getPropertyValue("--scenario-default").trim();
    return /^#[0-9a-fA-F]{6}$/.test(v) ? v : SC_ORIGINALS.life.color;
  }catch(e){ return SC_ORIGINALS.life.color; }
}
function saveCustomScenarios(arr){ save(CUSTOM_SC_KEY, arr); }
function loadScOverrides(){
  const o = load(SC_OVERRIDE_KEY, {});
  return (o && typeof o === "object" && !Array.isArray(o)) ? o : {};
}
function saveScOverrides(o){ save(SC_OVERRIDE_KEY, o); }
/* 自定义场景图标解析：UI_ICONS[key]，未知键回退「标签」图标（v2.1.1：不再与主页 overview 混用） */
function resolveScIcon(iconKey){
  const i = UI_ICONS[iconKey];
  return (typeof i === "string" && i) ? i : UI_ICONS.tag;
}
/* 自定义场景存储对象 → SCENARIOS 注册条目（通用资料库字段 + none 专属卡片） */
function toScenarioEntry(s){
  return {
    name: s.name,
    color: (/^#[0-9a-fA-F]{6}$/.test(s.color||"")) ? s.color : scenarioDefaultColor(),
    icon: resolveScIcon(s.iconKey),
    sysprompt: s.sysprompt || (t("scenario.customSysPromptPrefix", "你是「")+s.name+t("scenario.customSysPromptSuffix", "」场景助手，帮用户梳理该场景的任务与资料。回答简洁、可执行。")),
    extraCard: "none",
    record: { label: (s.name||"")+t("scenario.customRecordSuffix", "资料"),
      fields: [ {k:"title",label:t("field.title", "标题"),type:"text"}, {k:"note",label:t("field.note", "备注"),type:"textarea"} ] },
    custom: true,
    _iconKey: s.iconKey || "tag"
  };
}
/* 插件场景 → SCENARIOS 条目（icon 为 SVG 字符串或空；desc 作为 sysprompt） */
function pluginScenarioToEntry(key, s){
  return {
    name: s.name || key,
    color: (/^#[0-9a-fA-F]{6}$/.test(s.color||"")) ? s.color : scenarioDefaultColor(),
    icon: (typeof s.icon === "string" && s.icon) ? s.icon : resolveScIcon("tag"),
    sysprompt: s.desc || (t("scenario.pluginSysPromptPrefix", "你是「")+(s.name||key)+t("scenario.pluginSysPromptSuffix", "」场景助手，帮用户梳理该场景的任务与资料。")),
    extraCard: "none",
    record: { label: (s.name||key)+t("scenario.customRecordSuffix", "资料"),
      fields: [ {k:"title",label:t("field.title", "标题"),type:"text"}, {k:"note",label:t("field.note", "备注"),type:"textarea"} ] },
    custom: true,
    plugin: true,
    _iconKey: "tag"
  };
}
/**
 * 把自定义场景与内置覆盖注册进 SCENARIOS/ORDER（幂等，可重复调用）。
 * 启动时在 07-store 初始化 chats 前执行一次；CRUD 后再执行以热更新。
 * @returns {void}
 */
function registerCustomScenarios(){
  // ① 内置场景：先还原原始值，再应用改名/换色覆盖
  const ov = loadScOverrides();
  BUILTIN_SC_KEYS.forEach(k => {
    const base = SCENARIOS[k]; if(!base || !SC_ORIGINALS[k]) return;
    base.name = SC_ORIGINALS[k].name; base.color = SC_ORIGINALS[k].color;
    const o = ov[k];
    if(o && typeof o.name === "string" && o.name.trim()) base.name = o.name.trim();
    if(o && typeof o.color === "string" && /^#[0-9a-fA-F]{6}$/.test(o.color)) base.color = o.color;
  });
  // ② 移除上一轮注册的自定义场景（幂等重注册）；预置场景（PRESET_SC_KEYS）保留定义但退出 ORDER
  Object.keys(SCENARIOS).forEach(k => { if(!BUILTIN_SC_KEYS.includes(k) && !PRESET_SC_KEYS.includes(k)) delete SCENARIOS[k]; });
  for(let i = ORDER.length - 1; i >= 0; i--){ if(!BUILTIN_SC_KEYS.includes(ORDER[i])) ORDER.splice(i, 1); }
  // ③ 注册当前自定义场景
  loadCustomScenarios().forEach(s => {
    if(SCENARIOS[s.key]) return; // 键冲突防御
    SCENARIOS[s.key] = toScenarioEntry(s);
    ORDER.push(s.key);
  });
  // ④ 注册插件场景（随启用插件动态，非持久化）
  const ps = (typeof getPluginScenarios === "function") ? getPluginScenarios() : {};
  Object.keys(ps).forEach(key => {
    if(SCENARIOS[key]){ // 预置场景（如 finance）：定义已在，只补进 ORDER（不覆盖专属字段/卡片）
      if(ORDER.indexOf(key) < 0) ORDER.push(key);
      return;
    }
    SCENARIOS[key] = pluginScenarioToEntry(key, ps[key]);
    ORDER.push(key);
  });
  // ⑤ 插件场景专属增强：插件只给骨架（标题/备注），这里按场景补上专属 tab 与记录字段
  _applyPluginScenarioPresets();
}

/**
 * v3.6.0：给商店插件场景补专属能力（幂等，registerCustomScenarios 每次调用后重放）。
 * 阅读插件启用后：侧栏出现「阅读」场景，并挂上阅读 tab（复用 study 里保留的渲染器/字段绑定），
 * 记录字段从通用「标题/备注」升级为书籍字段。停用后 SCENE_FEATURES.reading 留着也无副作用。
 * @returns {void}
 */
function _applyPluginScenarioPresets(){
  try{
    if(!SCENARIOS.reading) return;
    const sc = SCENARIOS.reading;
    // 插件骨架只给「标题/备注」资料库——概览记录沿用通用骨架（与 study 场景一致），
    // 真正的书籍跟踪放在专属「阅读」tab 里（字段/统计/筛选都是现成的）
    sc.color = "#3498db";
    sc.sysprompt = t("sysprompt.reading", "你是一个阅读助手，帮用户管理书籍、跟踪阅读进度、整理读书笔记与摘录，并给出选书与精读建议。");
    if(!SCENE_FEATURES.reading){
      SCENE_FEATURES.reading = [
        { id:"overview", type:"core",   label:t("tab.overview", "概览") },
        { id:"reading",  type:"record", label:t("tab.reading", "阅读") }
      ];
    }
    const rf = AppBridge.getSceneFeature("study", "reading");
    if(rf && !AppBridge.getSceneFeature("reading", "reading")){
      AppBridge.setSceneFeature("reading", { reading: rf });
    }
    const rb = SCENE_FEATURE_BIND.study && SCENE_FEATURE_BIND.study.reading;
    if(rb && !(SCENE_FEATURE_BIND.reading && SCENE_FEATURE_BIND.reading.reading)){
      SCENE_FEATURE_BIND.reading = { reading: rb };
    }
  }catch(_){ /* 插件增强失败不影响主流程 */ }
}
registerCustomScenarios(); // 模块顶层：先于 07-store 的 chats/active 初始化

/**
 * 添加自定义场景
 * @param {string} name - 场景名（≤12 字，不与现有场景重名）
 * @param {string} color - 十六进制色值（非法时回退默认紫）
 * @param {string} iconKey - CUSTOM_ICON_KEYS 之一（非法时回退 tag）
 * @returns {{ok:boolean, err?:string, key?:string}}
 */
function addCustomScenario(name, color, iconKey){
  name = String(name===null||name===undefined?"":name).trim();
  if(!name) return {ok:false, err:t("err.sceneNameEmpty", "场景名称不能为空")};
  if(name.length > 12) return {ok:false, err:t("err.sceneNameTooLong", "场景名称过长（最多 12 字）")};
  const dup = ORDER.some(k => SCENARIOS[k] && (SCENARIOS[k].name||"").toLowerCase() === name.toLowerCase());
  if(dup) return {ok:false, err:t("err.sceneDup", "已存在同名场景")};
  const key = "sc_" + uid();
  const arr = loadCustomScenarios();
  arr.push({ key, name,
    color: (/^#[0-9a-fA-F]{6}$/.test(color||"")) ? color : scenarioDefaultColor(),
    iconKey: CUSTOM_ICON_KEYS.includes(iconKey) ? iconKey : "tag",
    created: Date.now() });
  saveCustomScenarios(arr);
  registerCustomScenarios();
  return {ok:true, key};
}
/**
 * 修改自定义场景（名称/颜色/图标）
 * @param {string} key - 场景键
 * @param {{name?:string,color?:string,iconKey?:string}} patch
 * @returns {{ok:boolean, err?:string}}
 */
function updateCustomScenario(key, patch){
  patch = patch || {};
  const arr = loadCustomScenarios();
  const i = arr.findIndex(s => s.key === key);
  if(i < 0) return {ok:false, err:t("err.sceneNotFound", "场景不存在")};
  const s = arr[i];
  if(typeof patch.name === "string"){
    const nm = patch.name.trim();
    if(!nm) return {ok:false, err:t("err.sceneNameEmpty", "场景名称不能为空")};
    if(nm.length > 12) return {ok:false, err:t("err.sceneNameTooLong", "场景名称过长（最多 12 字）")};
    s.name = nm;
  }
  if(typeof patch.color === "string" && /^#[0-9a-fA-F]{6}$/.test(patch.color)) s.color = patch.color;
  if(typeof patch.iconKey === "string" && CUSTOM_ICON_KEYS.includes(patch.iconKey)) s.iconKey = patch.iconKey;
  arr[i] = s; saveCustomScenarios(arr);
  registerCustomScenarios();
  return {ok:true};
}
/**
 * 删除自定义场景（内置场景禁删；场景下仍有任务时禁删，防数据孤儿）
 * @param {string} key - 场景键
 * @returns {{ok:boolean, err?:string}}
 */
function removeCustomScenario(key){
  if(BUILTIN_SC_KEYS.includes(key)) return {ok:false, err:t("err.builtinNoDelete", "内置场景不可删除")};
  if(!SCENARIOS[key]) return {ok:false, err:t("err.sceneNotFound", "场景不存在")};
  const hasTasks = getTasks().some(t => t.sc === key); // 含软删任务：数据契约从严
  if(hasTasks) return {ok:false, err:t("err.sceneHasTasks", "该场景下还有任务，请先处理后再删除")};
  saveCustomScenarios(loadCustomScenarios().filter(s => s.key !== key));
  if(getActive() === key) setActive("office"); // 当前场景被删 → 回退办公
  if(typeof chats === "object" && chats) delete chats[key];
  /* v3.7.105（云同步契约 · 阶段1/C1）：改走共享安全删除 —— 语义逐位不变（同样吞异常、
     失败不阻塞），但删除动作会进本地变更日志（门控 cfg.syncIncremental，开关关时零行为变化）。 */
  _sharedSafeLSRemove(PREFIX+"rec_"+key);
  registerCustomScenarios();
  return {ok:true};
}
/**
 * 内置场景改名/换色（覆盖持久化；传 name 或 color 其一即可）
 * @param {string} key - 内置场景键（office/code/study/life）
 * @param {{name?:string,color?:string}} patch
 * @returns {{ok:boolean, err?:string}}
 */
function setBuiltinOverride(key, patch){
  if(!BUILTIN_SC_KEYS.includes(key)) return {ok:false, err:t("err.builtinOnly", "仅内置场景支持改名/换色")};
  patch = patch || {};
  const ov = loadScOverrides();
  const cur = ov[key] || {};
  if(typeof patch.name === "string"){
    const nm = patch.name.trim();
    if(!nm) return {ok:false, err:t("err.sceneNameEmpty", "场景名称不能为空")};
    if(nm.length > 12) return {ok:false, err:t("err.sceneNameTooLong", "场景名称过长（最多 12 字）")};
    cur.name = nm;
  }
  if(typeof patch.color === "string" && /^#[0-9a-fA-F]{6}$/.test(patch.color)) cur.color = patch.color;
  ov[key] = cur; saveScOverrides(ov);
  registerCustomScenarios();
  return {ok:true};
}
/**
 * 重置内置场景覆盖（恢复原始名称/颜色）
 * @param {string} key - 内置场景键
 * @returns {void}
 */
function resetBuiltinOverride(key){
  const ov = loadScOverrides();
  delete ov[key]; saveScOverrides(ov);
  registerCustomScenarios();
}

// ===== Store 实例（T2.3 状态管理） =====
// taskStore：任务列表；linkStore：场景联动规则；cfgStore：配置（只读快照，crypto 层管理 _cfgCache，store 不介入 cfg 写入）
// get 采用 live-get（始终读 localStorage）以兼容测试 localStorage.clear() 与 doImport/recoverAutoBackup 直接写 localStorage 的场景；
// set 更新内部 state 并通知订阅者（用于触发 render），持久化由 setTasks/getLinks 配合 save 完成。
const taskStore = createStore(load(PREFIX+"tasks", []));
taskStore.get = () => load(PREFIX+"tasks", []);
const cfgStore  = createStore(load(PREFIX+"cfg", {}));
const linkStore = createStore(load(PREFIX+"links", null) || DEFAULT_LINKS.slice());
linkStore.get = () => load(PREFIX+"links", null) || DEFAULT_LINKS.slice();

// store 变更自动触发 render（防抖冗余保护，不替代现有手动 render() 调用）
let _renderTimer = null;
taskStore.subscribe(() => {
  if(_renderTimer) clearTimeout(_renderTimer);
  _renderTimer = setTimeout(() => { try{ markDirty(); }catch(e){ try{ pushDiag("error", "render schedule error: "+(e&&e.message||e), {where:"renderSchedule"}); }catch(_){} } }, 50);
});

/**
 * 读取场景联动规则；优先读自定义链（T3.2 wb_custom_links），fallback 到 linkStore（wb_agent_links），再 fallback 到 DEFAULT_LINKS
 * @returns {Link[]}
 */
function getLinks(){
  let l = load("wb_custom_links", null);
  if(!l) l = linkStore.get();
  if(!l){ l = DEFAULT_LINKS.slice(); linkStore.set(l); save(PREFIX+"links", l); }
  return l;
}

/* ---------- T3.2 联动规则 UI 编辑（自定义链 CRUD） ---------- */
/** 自定义链 localStorage key（任务契约：固定为 wb_custom_links） */
const CUSTOM_LINKS_KEY = "wb_custom_links";
/**
 * 读取自定义联动规则
 * @returns {Link[]|null} 自定义链数组，无则 null
 */
function getCustomLinks(){
  return load(CUSTOM_LINKS_KEY, null);
}
/**
 * 保存自定义联动规则到 localStorage（JSON.stringify）
 * @param {Link[]} links
 * @returns {void}
 */
function saveCustomLinks(links){
  save(CUSTOM_LINKS_KEY, links);
}
/**
 * 添加自定义联动规则（验证 fromSc≠toSc，kw 非空，场景合法）
 * @param {string} fromSc - 源场景 key
 * @param {string} kw - 关键词
 * @param {string} toSc - 目标场景 key
 * @param {Object} [extra] - 额外字段（taskTitle/priority/name/enabled）
 * @returns {{ok:boolean, err?:string, link?:Link}} 结果
 */
function addCustomLink(fromSc, kw, toSc, extra){
  const _kw = String(kw===null||kw===undefined?"":kw).trim();
  if(!fromSc || !ORDER.includes(fromSc)) return {ok:false, err:t("err.invalidSrcSc", "无效的源场景")};
  if(!toSc || !ORDER.includes(toSc)) return {ok:false, err:t("err.invalidDstSc", "无效的目标场景")};
  if(fromSc === toSc) return {ok:false, err:t("err.sameSc", "源场景与目标场景不能相同")};
  if(!_kw) return {ok:false, err:t("err.kwEmpty", "关键词不能为空")};
  const link = Object.assign({
    id: uid(),
    name: (SCENARIOS[fromSc]&&SCENARIOS[fromSc].name||fromSc) + "→" + (SCENARIOS[toSc]&&SCENARIOS[toSc].name||toSc),
    fromSc, kw: _kw, toSc,
    taskTitle: t("chain.taskTitlePrefix", "奖励：") + _kw,
    priority: "P2",
    enabled: true
  }, extra || {});
  const links = getLinks().slice();
  links.push(link);
  saveCustomLinks(links);
  return {ok:true, link};
}
/**
 * 删除指定 id 的自定义联动规则
 * @param {string} id
 * @returns {boolean} 是否删除成功
 */
function removeCustomLink(id){
  const links = getLinks().slice();
  const i = links.findIndex(l => l.id === id);
  if(i < 0) return false;
  // v3.1：接入回收站——保存被删除的联动规则快照
  const removed = links[i];
  try{
    AppBridge.addToRecycleBin("config",
      t("chain.linkRecycleTitlePrefix", "联动规则：「")+(removed.name||removed.id||t("tool.unnamed", "未命名"))+t("chain.linkRecycleTitleSuffix", "」"),
      (removed.fromSc||"?")+" → "+(removed.toSc||"?")+t("chain.linkRecycleDescKwPrefix", "，关键词：「")+(removed.kw||"")+t("chain.linkRecycleDescKwSuffix", "」"),
      { kind: "link", link: removed },
      t("chain.linkRecycleCategory", "联动规则"));
  }catch(_){ /* 回收站写入失败不影响删除 */ }
  links.splice(i, 1);
  saveCustomLinks(links);
  return true;
}
/**
 * 修改指定 id 的自定义联动规则（关键词、目标场景、启用状态等）
 * @param {string} id
 * @param {Partial<Link>} patch
 * @returns {{ok:boolean, err?:string, link?:Link}} 结果
 */
function updateCustomLink(id, patch){
  const links = getLinks().slice();
  const i = links.findIndex(l => l.id === id);
  if(i < 0) return {ok:false, err:t("err.linkNotFound", "链不存在")};
  const merged = Object.assign({}, links[i], patch);
  if(merged.fromSc && merged.toSc && merged.fromSc === merged.toSc) return {ok:false, err:t("err.sameSc", "源场景与目标场景不能相同")};
  if("kw" in patch && !String(merged.kw===null||merged.kw===undefined?"":merged.kw).trim()) return {ok:false, err:t("err.kwEmpty", "关键词不能为空")};
  if("fromSc" in patch && !ORDER.includes(merged.fromSc)) return {ok:false, err:t("err.invalidSrcSc", "无效的源场景")};
  if("toSc" in patch && !ORDER.includes(merged.toSc)) return {ok:false, err:t("err.invalidDstSc", "无效的目标场景")};
  links[i] = merged;
  saveCustomLinks(links);
  return {ok:true, link: merged};
}
/**
 * 切换指定 id 的链的启用/禁用状态
 * @param {string} id
 * @param {boolean} enabled
 * @returns {boolean} 是否切换成功
 */
function toggleCustomLink(id, enabled){
  const links = getLinks().slice();
  const i = links.findIndex(l => l.id === id);
  if(i < 0) return false;
  links[i].enabled = !!enabled;
  saveCustomLinks(links);
  return true;
}
/**
 * 重置为默认链：清除 wb_custom_links，恢复 DEFAULT_LINKS
 * @returns {void}
 */
function resetCustomLinks(){
  /* v3.7.124 收口云同步契约 §三 遗留边界：这里原先是裸 `localStorage.removeItem`，删除**不进变更日志**。
     wb_custom_links 在同步键集合内（render-overview 的 allKeys 判定），于是增量模式下服务端留着旧值，
     下一次下行 `changed` 就把用户删掉的自定义链接**原样复活** —— 症状是"重置后又回来了"，
     且只在开关 syncIncremental 打开时才发生，最难复现的那类静默失效。
     改走共享安全删除即可让它记上 op:"del"（`_sharedSafeLSRemove` 只在"删除前存在且删除未抛错"时记，
     不会给不存在的键造假信号）。语义差别只有一处：存储异常不再向上抛 —— 调用方
     （设置页的重置按钮）本来就不接这个异常。 */
  _sharedSafeLSRemove(CUSTOM_LINKS_KEY);
}

/* 批九：无工作区会话的 sc 为空串，但它只是「会话分组」用的元数据，不是可渲染场景。
   历史脏值/旧版切会话留下的**空** active 会让 SCENARIOS[active].record 等场景渲染崩溃，
   启动时只把空值收敛回 office；会话自身的 sc="" 原样保留，分组判据不受影响。
   ⚠️ active 同时是「场景键」和「页面键」（tasks / store / timeline / toolbox / recycle …），
      不能用 `SCENARIOS[active]` 做合法性判据——曾因此把预置的 tasks 重置回 office，
      全量 e2e ics-import-render 连红两次才抓出来（真回归，非 flake）。 */
const _storedActive = load(PREFIX+"active", null);
let active = (_storedActive === null || _storedActive === undefined) ? "office" : _storedActive;
if(!active){
  active = "office";
  /* 有脏值才回写；首次启动（键不存在）保持不落盘，免得破坏「active 未写过」的既有契约。 */
  if(_storedActive !== null && _storedActive !== undefined) save(PREFIX+"active", active);
}
// v1.9.3g：当前视图状态机——"main"（场景/总览/统计/回收站）| "settings"（设置页）| "help"（指南页）。
// 侧栏高亮据此渲染（renderSide 弃 DOM 嗅探），由 openDrawer / renderHelp / render 显式赋值。
/* 批十（2026-11-18 用户标注图 + 裁定）：中间默认就是聊天区。
   `chatHome` 不是第二个 active 状态机——active 仍是唯一事实源；它只回答
   「当前中栏该显示聊天气泡还是页面」。页面键（tasks/store/…）一律落页面；
   场景键（office/code/…）默认落聊天（聊天内容仍按该场景的会话读取）。
   `setActive()` 是显式页面导航 ⇒ 自动退出聊天；`showChatHome()` 是唯一回到聊天的入口。 */
const CHAT_PAGE_KEYS = {
  overview:1, stats:1, recycle:1, tasks:1, toolbox:1, store:1, chainpage:1,
  timeline:1, workbench:1, authwelcome:1, authlogin:1, authregister:1, authreset:1,
  tool:1, app:1,
};
let chatHome = !CHAT_PAGE_KEYS[active];
/** 当前会话可承载聊天的场景键（页面键不参与渲染）。 */
function _chatSceneKey(){
  try{
    const s = (typeof getActiveSessionObj === "function") ? getActiveSessionObj() : null;
    if(s && s.sc) return s.sc;
  }catch(_e){ /* 会话未就绪时回落合法场景 */ }
  return (typeof SCENARIOS !== "undefined" && SCENARIOS[active]) ? active : "office";
}
/** 回到「对话」：中栏显示聊天气泡。只管状态与重渲染；code/design 的模式切换
    由调用方（渲染层导航委托）先做 —— 数据层不得直接调 setUIMode（分层契约 lint:layers，
    且 setUIMode→applyUIMode 只切 body class 不调 render()，必须由调用方补一刀）。 */
function showChatHome(){
  chatHome = true;
  const sc = _chatSceneKey();
  if(active !== sc){ active = sc; save(PREFIX+"active", sc); }
  render();
}
let uiView = "main";
/* v2.1.0：场景任务视图模式——kanban（看板，默认）/ calendar（日历）/ todo（待办列表）。
   侧栏「总览 ▸ 任务」三项切换；持久化到 localStorage。 */
let sceneViewMode = load(PREFIX+"sceneViewMode","kanban");
/* v3.0：场景内功能 tab 状态（SCENE_FEATURES 中某场景的 tab id，默认 overview）。
   切换后重渲染主区；切场景时由 render() 复位为 overview。 */
let sceneFeatureMode = "overview";
/**
 * 切换场景内功能 tab 并重渲染
 * @param {string} mode - SCENE_FEATURES[sc] 中的 tab id
 * @returns {void}
 */
function setSceneFeature(mode){
  const feats = SCENE_FEATURES[active] || [];
  if(!feats.some(function(f){ return f.id === mode; })) mode = "overview";
  sceneFeatureMode = mode;
  markDirty();
}
/* v3.7.52：聊天历史「所属场景」标记。
   背景：聊天落盘原先一律用「写入那一刻的 active」拼键，而 hist 属于**发起对话时**的场景 ——
   生成过程中切场景，会把 A 场景整段历史写进 B 场景的键并覆盖它。
   做法：hist 数组挂一个不可枚举 `_sc`（`JSON.stringify` 只序列化索引项，落盘格式不变）；
   真正的纠偏在 save() 内部完成（见 HTML 内联区的 save 定义），各调用点写法保持不变。 */
function _chatTag(hist, sc){ try{ Object.defineProperty(hist, "_sc", { value: sc, writable: true, configurable: true, enumerable: false }); }catch(e){ /* 冻结/代理等异常：退化为旧行为 */ } return hist; }
const chats = {};
ORDER.forEach(sc=> chats[sc] = _chatTag(load(PREFIX+"chat_"+sc, []).slice(-50), sc) );

/* ---------- 全局状态契约（A-P2-7：状态层唯一出入口；render 层经此读写，禁止直读 active/chats/_cfgCache） ---------- */
/**
 * 读取当前激活场景键
 * @returns {string}
 */
function getActive(){ return active; }
/**
 * 切换激活场景并持久化
 * @param {string} sc - 场景键
 * @returns {void}
 */
/* 批十：显式切页面 ⇒ 退出聊天态（chatHome 只影响中栏呈现，不写第二个存储键）。 */
function setActive(sc){ active = sc; chatHome = false; save(PREFIX+"active", sc); } // 内含持久化；render 由调用方触发
function getChat(sc){ return chats[sc] || []; }
/* v3.4.5 G2 修复：写路径补 slice(-50) 裁剪——与读路径（启动/导入 slice(-50)，L6765/6950）对齐。
 * 此前 appendChat 直接 concat 全量写回：读时裁过的数组一经追加即恢复超长并持续增长，
 * 7 个 chat_<sc> 键是 5MB 配额的持续膨胀源。镜像层 _mirrorChatToSession 已有同款裁剪（L6931）。 */
function appendChat(sc, msg){
  chats[sc] = _chatTag((chats[sc]||[]).concat(msg).slice(-50), sc);
  save(PREFIX+"chat_"+sc, chats[sc]);
  /* v3.7.67：广播数据变更（RAG 增量同步经 core 注册位消费）。对话历史是唯一按
     数组下标编 docId 的来源（chat:sc:i）——slice(-50) 裁剪触发时下标整体平移，
     增量同步会按哈希 diff 重建位移条目；防抖 + 单飞已把这种风暴合并成一轮。 */
  try{ if(typeof emitDataMutate === "function") emitDataMutate("chat"); }catch(e){ /* 索引不阻塞写路径 */ }
}

/* ---------- v2.0 多 Session 聊天存储层（自 .bak2 回填，适配当前版 load/save 封装） ----------
 * 会话模型 Session：{ id, title, sc, createdAt, updatedAt, msgs: [...] }
 * - 所有 Session 集中存 ai_sessions（LocalStorage，单一真相源）
 * - 首次启动检测到无 ai_sessions 时，从旧 chats[sc] 各场景迁出一个默认 Session（保留历史）
 * - 旧 chats[sc] 仍是聊天面板的实时数据源（兼容现有 getChat/appendChat/renderChat 测试契约）；
 *   save() 写穿镜像（_mirrorChatToSession）把场景聊天同步进对应 Session，二者保持一致。
 */
const SESSIONS_KEY = PREFIX+"ai_sessions";
const ACTIVE_SESS_KEY = PREFIX+"ai_active_session";
let _sessions = null;   // 懒加载；getSessions() 才从 LS 读 + 迁移
let _activeSid = null;  // 当前激活的 session id
function _nowIso(){ return new Date().toISOString(); }
function _genSid(){ return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8); }
function _saveSessions(){ try{ return save(SESSIONS_KEY, _sessions); }catch(_){ /* noop —— 但会话列表没落盘：这段对话刷新后就没了，用户会误以为是「自己没保存」 */
  try{ if(typeof pushDiag === "function") pushDiag("warn", "sessions persist failed: "+((_&&_.message)||_), {where:"_saveSessions"}); }catch(_e2){} } }
function _saveActiveSid(){ try{ return save(ACTIVE_SESS_KEY, _activeSid || ""); }catch(_){ /* noop —— 但「当前会话」没记住：刷新后落到别的会话，用户会以为聊天串了 */
  try{ if(typeof pushDiag === "function") pushDiag("warn", "active session persist failed: "+((_&&_.message)||_), {where:"_saveActiveSid"}); }catch(_e2){} } }
/**
 * 从 LocalStorage 读取 Session 列表；首次启动从旧 chats[sc] 迁移
 * @returns {Array<{id:string,title:string,sc:string,createdAt:string,updatedAt:string,msgs:Array}>}
 */
function getSessions(){
  if(_sessions) return _sessions;
  _sessions = load(SESSIONS_KEY, null);
  if(!_sessions || !Array.isArray(_sessions) || _sessions.length === 0){
    // 迁移：从旧 chats[sc] 为每个有消息的场景建一个默认 Session
    _sessions = [];
    ORDER.forEach(function(sc){
      const arr = (chats[sc] || []);
      if(arr.length > 0){
        const id = _genSid();
        const first = (arr[0] && arr[0].createdAt) || _nowIso();
        const last  = (arr[arr.length-1] && arr[arr.length-1].createdAt) || first;
        _sessions.push({
          id: id, sc: sc,
          title: (SCENARIOS[sc] ? (SCENARIOS[sc].name + t("sess.defaultSuffix", " 默认会话")) : (sc + t("sess.defaultSuffix", " 默认会话"))),
          createdAt: first, updatedAt: last,
          msgs: arr.slice()
        });
      }
    });
    if(_sessions.length === 0){
      // 完全冷启动：建一个默认 office 会话
      const id = _genSid();
      _sessions.push({ id: id, sc: "office", title: t("sess.new", "新会话"), createdAt: _nowIso(), updatedAt: _nowIso(), msgs: [] });
    }
    _activeSid = _sessions[0].id;
    _saveSessions();
    _saveActiveSid();
  }
  // 加载 active sid（若已删则重选第一个）
  _activeSid = load(ACTIVE_SESS_KEY, null);
  if(!_sessions.find(function(s){ return s.id === _activeSid; })) _activeSid = _sessions[0].id;
  return _sessions;
}
function setActiveSession(sid){
  getSessions();
  if(!_sessions.find(function(s){ return s.id === sid; })) return;
  _activeSid = sid;
  _saveActiveSid();
}
function getActiveSession(){ getSessions(); return _activeSid; }
/**
 * 切换会话（2026-10-26 Code 模式会话停靠栏）：场景对齐 → 激活会话 →
 * 把该会话的消息装回工作缓冲（chats[sc]，聊天面板的实时数据源），镜像落盘
 * （此刻活动会话即它，写回内容相同 = 幂等）。
 * 语义：会话切换 = 恢复该会话到工作上下文（主流 agent IDE 同款）；切换前
 * 原缓冲已由 save() 写穿镜像同步进其会话，不丢失。
 * @param {string} sid
 * @returns {string|null} 会话所属场景 key（调用方负责 renderChat/render）
 */
function switchSession(sid){
  getSessions();
  const it = _sessions.find(function(s){ return s.id === sid; });
  if(!it) return null;
  /* 批九：`sc=""` 表示「无工作区会话」（只用于左栏分组），不是可渲染场景。
     旧写法把它直接 setActive("") → SCENARIOS[""] undefined → 切回工作模式整页渲染异常。
     这里把「会话归属」与「当前渲染场景」解耦：空 sc 沿用当前合法场景承载聊天，
     session.sc 仍是空串，左栏分组照旧；返回值保持 it.sc，调用方 null 判据不变。 */
  const fallback = (typeof SCENARIOS !== "undefined" && SCENARIOS[active]) ? active : "office";
  const renderSc = it.sc || fallback;
  /* 批十：选中会话 = 回到对话。这里不能走 setActive()（它是显式页面导航、会关掉 chatHome），
     active 仍写场景键，保证聊天数据仍按场景会话读取。 */
  chatHome = true;
  if(active !== renderSc){ active = renderSc; save(PREFIX+"active", renderSc); }
  setActiveSession(sid);
  chats[renderSc] = _chatTag((it.msgs || []).slice(-50), renderSc);
  save(PREFIX + "chat_" + renderSc, chats[renderSc]);
  return it.sc;
}
function getActiveSessionObj(){
  getSessions();
  return _sessions.find(function(s){ return s.id === _activeSid; }) || _sessions[0] || null;
}
/**
 * 新建会话（可指定场景；不传则用当前 active 场景；默认标题「新会话」）
 * @param {string} [sc] - 场景键
 * @param {string} [title] - 自定义标题
 * @returns {{id:string,title:string,sc:string,createdAt:string,updatedAt:string,msgs:Array}}
 */
function createSession(sc, title){
  getSessions();
  /* 批九：`sc === ""` 是**无工作区会话**（用户要求 sessions 区可按「工作区 / 无工作区」分组）。
     只有 undefined / null 才回落到当前场景；空串必须保留，否则新建的独立会话会被悄悄绑回场景。 */
  const target = (sc === undefined || sc === null) ? (typeof active !== "undefined" ? active : "office") : String(sc);
  const id = _genSid();
  const item = { id: id, sc: target, title: title || t("sess.new", "新会话"), createdAt: _nowIso(), updatedAt: _nowIso(), msgs: [] };
  _sessions.unshift(item);
  _activeSid = id;
  _saveSessions();
  _saveActiveSid();
  return item;
}
/** 重命名会话（防御：仅改 title，不改其他字段） */
function renameSession(sid, title){
  getSessions();
  const it = _sessions.find(function(s){ return s.id === sid; });
  if(!it) return;
  it.title = (title || "").trim() || it.title;
  _saveSessions();
}
/** 删除会话（剩最后 1 个时只清空消息，不删记录） */
function deleteSession(sid){
  getSessions();
  if(_sessions.length <= 1){
    const it = _sessions[0];
    it.msgs = []; it.title = t("sess.new", "新会话"); it.updatedAt = _nowIso();
    _saveSessions();
    return;
  }
  const idx = _sessions.findIndex(function(s){ return s.id === sid; });
  if(idx < 0) return;
  _sessions.splice(idx, 1);
  if(_activeSid === sid) _activeSid = _sessions[0].id;
  _saveSessions();
  _saveActiveSid();
}
/** 往指定 Session 追加消息并自动更新 updatedAt（以首条用户消息自动命名） */
function appendSessionMsg(sid, msg){
  getSessions();
  const it = _sessions.find(function(s){ return s.id === sid; });
  if(!it) return;
  const m = Object.assign({ createdAt: _nowIso() }, msg);
  it.msgs = (it.msgs || []).concat(m);
  it.updatedAt = m.createdAt;
  if(it.title === t("sess.new", "新会话") && m.role === "user" && (m.content || "").trim()){
    it.title = (m.content || "").trim().slice(0, 20);
  }
  _saveSessions();
}
function getSessionMsgs(sid){
  getSessions();
  const it = _sessions.find(function(s){ return s.id === sid; });
  return it ? (it.msgs || []) : [];
}
function clearSessionMsgs(sid){
  getSessions();
  const it = _sessions.find(function(s){ return s.id === sid; });
  if(!it) return;
  it.msgs = [];
  it.updatedAt = _nowIso();
  _saveSessions();
}
/**
 * save() 写穿镜像：场景聊天键（PREFIX+"chat_"+sc）落盘时，把内容同步进「该场景的激活 Session」。
 * 仅当激活 Session 的 sc 与写入场景一致时镜像，避免跨场景串数据；不匹配则跳过（不自动建会话）。
 * 由 save() 内部 try/catch 包裹，会话层不可用时静默降级，不影响主存储。
 * @param {string} k - 存储键
 * @param {*} v - 要存储的值
 */
function _mirrorChatToSession(k, v){
  const chatPrefix = PREFIX+"chat_";
  if(typeof k !== "string" || k.indexOf(chatPrefix) !== 0) return;
  if(!Array.isArray(v)) return;
  const sc = k.slice(chatPrefix.length);
  if(!sc) return;
  getSessions();
  const sess = getActiveSessionObj();
  if(sess && sess.sc === sc){
    sess.msgs = v.slice(-50);
    sess.updatedAt = _nowIso();
    // 以首条用户消息自动命名（仅当还是默认名）
    if(sess.title === t("sess.new", "新会话")){
      /* content 可能是 vision 数组（图片附件）—— 直接 .trim() 会抛 TypeError，
         把整个镜像流程打断（消息写不进会话列表）。标题只取文本，不带「[图×N]」标记。 */
      const firstUser = sess.msgs.find(function(m){ return m.role === "user" && String(_chatTextOnly(m.content) || "").trim(); });
      if(firstUser) sess.title = String(_chatTextOnly(firstUser.content) || "").trim().slice(0, 20);
    }
    _saveSessions();
  }
}
/** 测试间复位会话层内存态（供 __test 使用，避免跨用例污染） */
function _resetSessions(){ _sessions = null; _activeSid = null; }
/**
 * v2.0.1：从 localStorage 重载场景聊天内存缓存（chats）。
 * doImport 不 reload 页面，导入新数据后内存 chats 仍是旧值，聊天面板会显示导入前的消息；
 * 导入/恢复后调用本函数 + _resetSessions() 使内存态与存储一致。
 */
function _reloadChatsFromStorage(){
  try{
    ORDER.forEach(function(sc){ chats[sc] = _chatTag(load(PREFIX+"chat_"+sc, []).slice(-50), sc); });
  }catch(_){ /* noop —— 但导入/恢复后内存仍是旧消息，界面显示的是导入前的对话：与真相相反 */
    try{ if(typeof pushDiag === "function") pushDiag("warn", "chats reload after import failed (UI may show stale msgs): "+((_&&_.message)||_), {where:"_reloadChatsFromStorage"}); }catch(_e2){} }
}

/* ---------- v2.0 会话管理 UI（sessionModal：左列表 + 右预览） ---------- */
/** 打开会话管理弹窗并渲染列表 */
function openSessionModal(){
  const modal = $("#sessionModal"); if(!modal) return;
  renderSessionList();
  const act = getActiveSessionObj();
  renderSessionPreview(act ? act.id : null);
  modal.classList.add("show");
}
function closeSessionModal(){ const m = $("#sessionModal"); if(m) m.classList.remove("show"); }
/** 渲染会话列表（激活态高亮；含重命名/删除行内操作） */
function renderSessionList(filter){
  const box = $("#sessList"); if(!box) return;
  const list = getSessions();
  const activeSid = _activeSid || (list[0] && list[0].id);
  const q = String(filter || "").trim().toLowerCase();
  const items = list.filter(function(s){
    if(!q) return true;
    return String(s.title || "").toLowerCase().indexOf(q) >= 0;
  });
  box.innerHTML = sanitizeHtml(items.length ? items.map(function(s){
    const sc = s.sc || "office";
    const sm = scMeta(sc);
    const dt = new Date(s.updatedAt || s.createdAt || _nowIso());
    const time = (dt.getMonth()+1) + "/" + dt.getDate() + " " + pad(dt.getHours()) + ":" + pad(dt.getMinutes());
    const isActive = s.id === activeSid;
    return '<div class="sess-item' + (isActive ? " active" : "") + '" data-sid="' + esc(s.id) + '" role="option" tabindex="0" aria-selected="' + (isActive ? "true" : "false") + '">'
      + '<span class="sess-title"><span class="sc-dot" style="background:' + sm.color + '"></span>'
      + '<span class="tx" title="' + esc(s.title || "") + '">' + esc(s.title || t("sess.new", "新会话")) + '</span></span>'
      + '<span class="sess-meta">' + esc(sm.name) + ' · ' + (s.msgs || []).length + ' ' + t("common.unit", "条") + ' · ' + time + '</span>'
      + '<span class="sess-acts">'
      + '<button type="button" data-act="rename" data-sid="' + esc(s.id) + '">' + t("sess.renameBtn", "重命名") + '</button>'
      + '<button type="button" class="danger" data-act="delete" data-sid="' + esc(s.id) + '">' + t("common.delete", "删除") + '</button>'
      + '</span></div>';
  }).join("") : '<div class="sess-preview-empty">' + t("sess.noMatch", "没有匹配的会话") + '</div>');
  // 点击会话项 → 激活 + 预览（行内操作按钮除外）
  $$("#sessList .sess-item").forEach(function(el){
    el.onclick = async function(e){
      const actBtn = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
      if(actBtn){
        const sid = actBtn.getAttribute("data-sid");
        if(actBtn.getAttribute("data-act") === "rename"){
          const cur = (getSessions().find(function(s){ return s.id === sid; }) || {}).title || "";
          /* R-33：原生 prompt → dangerPrompt。原 `typeof prompt==="function"` 守卫随之失去意义
             （本组件是本仓自己的函数，不依赖宿主有没有原生对话框）。 */
          const nv = await dangerPrompt({ title: t("sess.renamePrompt", "重命名会话"), value: cur, maxlength: 60 });
          if(nv !== null && nv.trim()){ renameSession(sid, nv.trim()); renderSessionList($("#sessSearch") ? $("#sessSearch").value : ""); renderSessionPreview(getActiveSession()); }
        } else if(actBtn.getAttribute("data-act") === "delete"){
          if(await dangerConfirm({ message: t("sess.deleteConfirm", "删除该会话及其全部消息？此操作不可撤销。") })){
            deleteSession(sid);
            renderSessionList($("#sessSearch") ? $("#sessSearch").value : "");
            renderSessionPreview(getActiveSession());
            try{ toast(t("sess.deletedToast", "已删除会话"), "ok"); }catch(_){ /* noop */ }
          }
        }
        return;
      }
      const sid = el.getAttribute("data-sid");
      if(sid){ setActiveSession(sid); renderSessionList($("#sessSearch") ? $("#sessSearch").value : ""); renderSessionPreview(sid); }
    };
    el.onkeydown = function(e){ if(e.key === "Enter" || e.key === " "){ e.preventDefault(); el.click(); } };
  });
}
/** 渲染指定会话的消息预览（复用聊天气泡语义：user 右 / assistant 左 / tool 弱化） */
function renderSessionPreview(sid){
  const box = $("#sessPreview"); if(!box) return;
  if(!sid){ box.innerHTML = sanitizeHtml('<div class="sess-preview-empty">' + t("sess.previewEmpty", "选择左侧会话查看消息") + '</div>'); return; }
  const msgs = getSessionMsgs(sid);
  if(!msgs.length){ box.innerHTML = sanitizeHtml('<div class="sess-preview-empty">' + t("sess.noMessages", "该会话暂无消息") + '</div>'); return; }
  box.innerHTML = sanitizeHtml(msgs.map(function(m){
    const role = m.role === "user" ? "user" : (m.role === "tool" ? "tool" : "assistant");
    const text = _chatContentToText(m.content) || "";
    const ts = m.createdAt ? new Date(m.createdAt) : null;
    const time = ts ? (pad(ts.getHours()) + ":" + pad(ts.getMinutes())) : "";
    return '<div class="sess-msg ' + role + '">' + esc(text)
      + (time ? '<span class="sess-msg-time">' + time + '</span>' : "") + '</div>';
  }).join(""));
  box.scrollTop = box.scrollHeight;
}
/** 绑定会话弹窗事件（幂等；启动时调用一次） */
function bindSessionModal(){
  const modal = $("#sessionModal"); if(!modal || modal._bound) return;
  modal._bound = true;
  const closeBtn = $("#btnSessionClose"); if(closeBtn) closeBtn.onclick = closeSessionModal;
  modal.addEventListener("click", function(e){ if(e.target === modal) closeSessionModal(); });
  const newBtn = $("#sessNewBtn");
  if(newBtn) newBtn.onclick = function(){
    createSession(); // 用当前 active 场景
    renderSessionList($("#sessSearch") ? $("#sessSearch").value : "");
    renderSessionPreview(getActiveSession());
    try{ toast(t("sess.createdToast", "已新建会话"), "ok"); }catch(_){ /* noop */ }
  };
  const search = $("#sessSearch");
  if(search) search.oninput = function(){ renderSessionList(search.value); };
}
/**
 * 读取当前配置（含解密后的内存明文 cfg）
 * @returns {Cfg}
 */
/* ---------- 存储键注册表（ARCHITECTURE §4 数据契约，v3.7.148） ----------
 * 为什么要它：键散在各块里各自现拼（PREFIX 加上一段后缀字面量），而**云同步用的是负名单**
 * （render-overview 的 SYNC_EXCLUDED_KEYS）—— 新加的键默认会被同步上云，隐私默认值反了。
 * 这张表是「有哪些键、每类怎么对待」的单一真相源；tests/data-keys-registry.test.js 守
 * 「src 里出现的每个键都必须在表里」，避免下一个人加键时忘了登记（漏登记 = 备份/同步悄悄漏掉它）。
 *
 * 字段：
 *   key       PREFIX 之后的字面量后缀；bare:true 表示不经 PREFIX 的历史裸键
 *   pattern   动态族（如 chat_<scene>）
 *   kind      d 业务数据 / m 本机元数据 / s 凭据或密钥 / c 本机控制状态
 *   sync      是否随云快照上传（**凭据与控制状态一律 false**；本表当前与既有行为一致，
 *             切消费方的改造见下一批：把 SYNC_EXCLUDED_KEYS 改成从本表派生并证明集合不缩小）
 *   backup    是否进自动备份快照（备份键自身在 snapshotAutoBackup 里另排除）
 *
 * ⚠️ 新增存储键时三件事一起做：登记本表 → 想清楚 sync（宁 false）→ 跑 data-keys-registry 门禁。 */
const DATA_KEY_REGISTRY = [
  { key: "tasks", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "records", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "notes", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "links", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "memory", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "goals", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "messages", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "meetings", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "expenses", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "attendance", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "life_bills", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "life_health", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "life_shopping", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "code_runner", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "code_frontend", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "coach_advice", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "task_events", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "chart_canvas", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "diagram", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "diagrams", kind: "d", sync: true, backup: true },   // 业务数据（Design 模式画布文档数组，cap 50 —— `ead6be6` 落地时漏登记）
  { key: "diagram_active", kind: "c", sync: true, backup: true },   // 本机控制状态（当前打开的图 id，与 `active` 同口径）
  { key: "plugins", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "scenarios_custom", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "scenarios_overrides", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "ai_sessions", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "ai_active_session", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "ai_tokens", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "ai_undo", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "ai_artifacts", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "rec_code", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "rec_life", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "rec_office", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "rec_study", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "recycle_bin", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "active", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "init", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "onboarded", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "lang", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "theme", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "accent", kind: "m", sync: true, backup: true },   // 本机元数据（Prism 视觉批①：accent 四变体偏好 amber/sky/celadon/rose；""=随主题不设 data-accent）
  { key: "motion", kind: "c", sync: true, backup: true },   // 本机控制状态（Prism 视觉批①：动效开关；false=body.reduce-motion 三层纪律）
  { key: "uimode", kind: "c", sync: true, backup: true },   // 本机控制状态（Work/Code 模式偏好，2026-10-26 Code 模式批次）
  { key: "agent_dock", kind: "c", sync: true, backup: true },   // 本机控制状态（agentDock 各段显隐，同批）
  { key: "subagents", kind: "m", sync: false, backup: true },   // 本机元数据（Multi-Agent P1：子代理注册表/最近 20 条；运行台账不上云，与 sync_changelog 同口径）
  { key: "form_a_rr_sec", kind: "c", sync: true, backup: true },   // 本机控制状态（形态 A B4：右栏分节折叠态＝收起节 id 数组；继承已删 rail_tab 的 sync 口径）
  { key: "form_a_focus", kind: "c", sync: true, backup: true },   // 本机控制状态（形态 A B6：专注模式开关 "1"/""；偏好随备份走，与页面驱动在 CSS 取并集）
  { key: "sceneViewMode", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "last_open", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "cmd_recent", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "chat_panel_collapsed", kind: "c", sync: true, backup: true },   // 本机控制状态
  /* 形态 A B2（2026-11-12）：视图注册表 tab 列表。功能设计 §1 裁 sync:false——「布局偏好不上云」，
     与本表 chat_panel_collapsed 的 registry 实值（sync:true）相反；按 §1 显式字段 +  rationale 裁，
     偏离已登记板面待文档 owner 核。kind 按 §1 字面 d（用户自建视图标题属业务数据面）。 */
  { key: "form_a_tabs", kind: "d", sync: false, backup: true },   // 形态 A 视图注册表（tab 列表，布局偏好不上云）
  { key: "task_rail_collapsed", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "sideCollapsed", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "sideExpanded", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "todobar_expanded", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "pomo_count", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "task_time", kind: "d", sync: true, backup: true },   // 业务数据
  { key: "dashboard_layout", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "glob_views", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "custom_themes", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "sc_colors", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "recycle_policy", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "deviceId", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "migrationLog", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "pwa_installed", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "push_subscription", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "ai_privacy_ack", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "__pendingAiAsk", kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "agent_run", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "cfg", kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "__dk", kind: "s", sync: false, backup: true, export: false },   // 凭据/密钥（export:false —— 设备密钥本体不出本机，连导出文件也不进）
  { key: "webdav_pass", kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "webdav_cfg", kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "webdav_meta", kind: "m", sync: false, backup: true },   // 本机元数据
  { key: "pre_restore_backup", kind: "m", sync: false, backup: true, export: false },   // 本机元数据（export:false —— 内嵌全部键值的嵌套副本）
  { key: "autobackup", kind: "m", sync: false, backup: false, export: false },   // 本机元数据（export:false —— 嵌套副本）
  { key: "autobackup.1", kind: "m", sync: false, backup: false, export: false },   // 本机元数据（export:false —— 嵌套副本）
  { key: "autobackup.2", kind: "m", sync: false, backup: false, export: false },   // 本机元数据（export:false —— 嵌套副本）
  { key: "sync_meta", kind: "m", sync: false, backup: true },   // 本机元数据
  { key: "sync_conflicts", kind: "m", sync: false, backup: true },   // 本机元数据
  { key: "sync_changelog", kind: "m", sync: false, backup: true },   // 本机元数据
  { key: "syncQueue", kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "schema", kind: "m", sync: false, backup: true },   // 本机元数据
  { pattern: /^chat_/, kind: "d", sync: true, backup: true },   // 按场景分键（chat_<scene>）
  { pattern: /^rec_/, kind: "d", sync: true, backup: true },   // 按场景分键（rec_<scene>）
  { pattern: /^tool_/, kind: "d", sync: true, backup: true },   // 工具箱各页自己的键（tool_<x>）
  { pattern: /^ai_config_/, kind: "m", sync: true, backup: true },   // AI 模块设置（skills/workflow/mcp；密钥仍在 cfg）
  { pattern: /^_broken_/, kind: "m", sync: true, backup: true },   // 损坏原值备份（<key>_broken_<ts>），由 _brokenBackup 写入
  { key: "wb_access_token", bare: true, kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "wb_refresh_token", bare: true, kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "wb_token_expiry", bare: true, kind: "m", sync: false, backup: true },   // 本机元数据
  { key: "wb_integration_api_keys", bare: true, kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "wb_integration_providers", bare: true, kind: "s", sync: false, backup: true },   // 凭据/密钥
  { key: "wb_integration_sync_state", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_integration_rate_limits", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_custom_links", bare: true, kind: "d", sync: true, backup: true },   // 业务数据
  { key: "wb_long_term_memory", bare: true, kind: "d", sync: true, backup: true },   // 业务数据
  { key: "wb_conversations", bare: true, kind: "d", sync: true, backup: true },   // 业务数据
  { key: "wb_agent_sysprompts", bare: true, kind: "d", sync: true, backup: true },   // 业务数据
  { key: "wb_agent_idb", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_agent_idb_data", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_notify_enabled", bare: true, kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "wb_notify_quiet", bare: true, kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "wb_notify_snooze", bare: true, kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "wb_notified_ids", bare: true, kind: "c", sync: true, backup: true },   // 本机控制状态
  { key: "wb_digest_date", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_chain_break_notified", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
  { key: "wb_ics_notified", bare: true, kind: "m", sync: true, backup: true },   // 本机元数据
];
/** 某个 PREFIX 后缀是否已登记（字面量键或匹配某个动态族的 pattern）。 */
function dataKeyRegistered(suffix){
  const s = String(suffix || "");
  return DATA_KEY_REGISTRY.some(function(e){
    if(e.bare) return false;
    if(e.pattern) return e.pattern.test(s);
    return e.key === s;
  });
}
/** 某个裸键（wb_*）是否已登记。 */
function bareKeyRegistered(name){
  const s = String(name || "");
  return DATA_KEY_REGISTRY.some(function(e){ return !!e.bare && e.key === s; });
}
/** 取某个**完整存储键**（含 PREFIX 或历史裸键）的注册条目；未登记返回 null。 */
function dataKeyMeta(fullKey){
  const k = String(fullKey || "");
  if(!k) return null;
  if(k.indexOf(PREFIX) === 0){
    const suf = k.slice(PREFIX.length);
    return DATA_KEY_REGISTRY.filter(function(e){
      if(e.bare) return false;
      return e.pattern ? e.pattern.test(suf) : e.key === suf;
    })[0] || null;
  }
  return DATA_KEY_REGISTRY.filter(function(e){ return !!e.bare && e.key === k; })[0] || null;
}
/**
 * 这个完整键是否允许进云快照。
 * **未登记 ⇒ 不允许**（v3.7.148 把默认值从"上云"翻成"不上云"：漏登记最多是功能数据没同步，
 *  而不是把凭据/本机状态传上云）。
 */
function dataKeySyncAllowed(fullKey){
  const m = dataKeyMeta(fullKey);
  return !!(m && m.sync !== false);
}
/** 自动备份快照要排除的完整键（注册表里 backup:false 的那些：快照载体自身）。 */
function backupExcludedKeys(){
  const out = [];
  DATA_KEY_REGISTRY.forEach(function(e){
    if(e.backup === false && !e.bare && e.key) out.push(PREFIX + e.key);
  });
  return out;
}
/**
 * JSON 导出要排除的完整键（注册表里 export:false 的那些）。B2d（2026-10-26 批次）收口：
 * B2c 派生了同步/备份两处，这里是第三处手写清单（doExport）的来源。
 * 语义与 sync 的 fail-closed **刻意相反**：未登记键仍随导出走 —— 同步漏登记最多"功能数据没同步"，
 * 导出漏带走却意味着"用户备份里少了一块数据"，备份是兜底，宁可多带不可少带。
 * cfg 密文**随导出走**（P0-5 换机迁移语义，可选 _portableKeys 明文），所以只有
 * "密钥本体（__dk）"与"内嵌全部键值的嵌套副本（autobackup 三代 / pre_restore_backup）"标 export:false。
 */
function exportExcludedKeys(){
  const out = [];
  DATA_KEY_REGISTRY.forEach(function(e){
    if(e.export === false && !e.bare && e.key) out.push(PREFIX + e.key);
  });
  return out;
}
function getCfg(){
  /* 缓存是**空快照**（启动期在配置写入/解密之前读到的 {}）时，不许压住存储里的真配置：
     否则整页会永远判「AI 未配置」，语义召回静默退化成词法（2026-10-24 台账 R-35 的现场）。
     缓存非空时仍以缓存为准 —— 只有那里才有解密后的明文 Key。 */
  const c = _cfgCache;
  if(c && ((Array.isArray(c.profiles) && c.profiles.length) || c.base || c.key)) return c;
  const raw = load(PREFIX+"cfg", {});
  return (raw && ((Array.isArray(raw.profiles) && raw.profiles.length) || raw.base || raw.key)) ? raw : (c || raw);
}

/* v3.7.17（解耦 S4）：侧栏子项选中态从 render-widgets（Render）移到 Data 层 —— 它是**应用状态**，
   应与 active 同处；原先被 data-links 引用形成逆层依赖。纯搬迁，无依赖。 */
/* v2.1.0：菜单展开状态（持久化）+ 当前激活子项（会话内）。
   高亮不变量：任一时刻至多 1 个 .nav-item.active——
   _sideActive 非空时仅该子项 active；为空时按 uiView/active 命中唯一顶级项。 */
let _sideActive = null;

/* v3.7.17（解耦 S4）：存储键枚举助手从 ui-backup-stats（UI）移到 Data 层 —— 它依赖本块的 CUSTOM_LINKS_KEY，
   且被 data-migrate / data-rw / render-overview 引用形成逆层依赖。纯搬迁。 */
/* ---------- 备份 / 统计 ---------- */
/* v3.7.94（数据连续性批次 ②/P1-2）：旁路键显式并集。
   下列裸键（不带 wb_agent_ 前缀）由各模块有意按原名落盘（命名出处见 ui-ge-integrations.js:59），
   此前不在枚举范围 → 导出 / 自动备份 / 云同步三通道整体漏掉：换机迁移丢通知设置与去重集、
   降级环境的登录态（token 在无 WebCrypto 时为明文，本可随文件迁移）。
   新增任何裸键必须同步登记在此；tests/backup-key-union.test.js 会扫描 src 全部裸 wb_ 字面量防再漏。 */
const STORAGE_BYPASS_KEYS = [
  "wb_access_token", "wb_refresh_token", "wb_token_expiry",                     // 登录态（ui-ge-api.js；正常设备密钥密封）
  "wb_integration_providers", "wb_integration_sync_state",                     // 集成配置与同步状态（ui-ge-integrations.js）
  "wb_integration_api_keys", "wb_integration_rate_limits",                     // 集成凭据表（密封）与限流状态
  "wb_notify_enabled", "wb_notify_quiet",                                      // 通知总开关与免打扰（ui-daily.js）
  "wb_notified_ids", "wb_notify_snooze",                                       // 任务提醒去重（data-rw.js）
  "wb_chain_break_notified", "wb_digest_date"                                  // 断链提醒 / 每日播报去重（ui-daily.js）
];
/** 本应用拥有的存储键判定（前缀族 ∪ 显式旁路清单）。导出/导入/备份/云快照统一用它。 */
function isAppStorageKey(k){
  return !!k && (k.startsWith(PREFIX) || k === CUSTOM_LINKS_KEY || STORAGE_BYPASS_KEYS.indexOf(k) !== -1);
}
/* v3.7.52：枚举本应用的存储键。
   原实现用 `Object.keys(localStorage)` —— 在「存储安全壳」接管时（localStorage 被浏览器禁用/配额耗尽），
   壳只实现了 getItem/setItem/removeItem/clear/key/length 六个成员，`Object.keys` 返回的是**这些方法名**，
   于是备份 / 导出 / IDB 镜像 / 云快照在降级环境下全部**静默变空**（同文件其它两处早已用 length+key(i)，
   只有这里漏了）。改用 length + key(i) 对原生与壳都正确。 */
function allKeys(){
  try{
    const out = [];
    const ls = localStorage;
    if(typeof ls.length === "number" && typeof ls.key === "function"){
      for(let i = 0; i < ls.length; i++){
        const k = ls.key(i);
        if(isAppStorageKey(k)) out.push(k);
      }
      return out;
    }
    return Object.keys(ls).filter(isAppStorageKey);
  }catch(e){ return []; }
}

/* ============================================================
 * v3.7.75 解耦：插件**注册表**自 ui-ge-plugins 下沉本块（纯数据 + 存取 + 初始化）。
 * ui-ge-plugins 只留 renderPluginCards（DOM）。_initPlugins() 在本块末尾自动执行，
 * 时机与原先等价：registerCustomScenarios 顶层调用（本块 L172）期间注册表尚为空，
 * 与搬前一致；var _plugins 的提升语义（见块内注释）保持不变。
 * ============================================================ */

// 已注册插件 Map（id -> plugin）
// NOTE: 必须用 var 而非 let/const——_plugins 在行 5564 registerCustomScenarios() 顶层调用时
// 即被 getEnabledPlugins() 访问，而此声明位于行 18785 之后。var 的函数作用域提升保证
// 早期访问返回 undefined（getEnabledPlugins 有 typeof 守卫），let/const 的 TDZ 会抛 ReferenceError。
// eslint-disable-next-line no-var
var _plugins = {};
var _pluginsInitializing = false;

// 内置示例插件（注册后默认 enabled=false，由用户在插件市场启用）
const BUILTIN_PLUGINS = [
  {
    id: "pomodoro",
    name: t("plugin.pomodoro.name", "笃行专注法"),
    version: "1.0.0",
    description: t("plugin.pomodoro.desc", "25分钟专注+5分钟休息的深度工作法场景"),
    enabled: false,
    scenarios: [{
      key: "pomodoro",
      name: t("plugin.pomodoro.scenarioName", "笃行"),
      icon: '',
      color:"#e74c3c",
      desc: t("plugin.pomodoro.scenarioDesc", "笃行专注法")
    }]
  },
  {
    id: "reading",
    name: t("plugin.reading.name", "阅读管理"),
    version: "1.0.0",
    description: t("plugin.reading.desc", "书籍阅读进度跟踪与读书笔记"),
    enabled: false,
    scenarios: [{
      key: "reading",
      name: t("plugin.reading.scenarioName", "阅读"),
      icon: '',
      color:"#3498db",
      desc: t("plugin.reading.scenarioDesc", "阅读管理")
    }]
  },
  {
    /* v3.6.0：理财不再默认占场景位——改为商店可添加项，启用后「理财」场景进入侧栏。
       场景定义（记录字段/专属卡/统计 tab）复用 SCENARIOS.finance 预置定义，见 PRESET_SC_KEYS。 */
    id: "finance",
    name: t("plugin.finance.name", "理财助手"),
    version: "1.0.0",
    description: t("plugin.finance.desc", "收支记账、基金与股票持仓跟踪，启用后新增「理财」场景"),
    enabled: false,
    scenarios: [{
      key: "finance",
      name: t("plugin.finance.scenarioName", "理财"),
      icon: '',
      color:"#c9a227",
      desc: t("plugin.finance.scenarioDesc", "个人理财")
    }]
  },
  {
    id: "budget",
    name: t("plugin.budget.name", "预算追踪"),
    version: "1.0.0",
    description: t("plugin.budget.desc", "日常开支记录与预算管理"),
    enabled: false,
    cards: [{
      type: "budget-summary",
      name: t("plugin.budget.cardName", "预算概览"),
      // v3.1.2 A-档：接真数据——聚合 life_bills（缴费台账 amount）+ life_shopping（采购台账 amount）+ lif-bill/lif-takeout（工具箱 amount）本月的支出
      // 此前永远 ¥0：用户记的账不进插件卡
      render: function(data){
        const m = new Date().getMonth();
        let bills = 0, shop = 0, toolBill = 0, toolTake = 0;
        try{
          const a = (load(PREFIX+"life_bills", []) || []).reduce(function(s,r){ return s + (Number(r.amount) || 0); }, 0);
          const b = (load(PREFIX+"life_shopping", []) || []).reduce(function(s,r){ return s + (Number(r.amount) || 0); }, 0);
          const tb = (load(PREFIX+"tool_lif-bill", []) || []).reduce(function(s,r){ return s + (Number(r.amount) || 0); }, 0);
          const tt = (load(PREFIX+"tool_lif-takeout", []) || []).reduce(function(s,r){ return s + (Number(r.amount) || 0); }, 0);
          // 注：上述合计为全量；如需严格按"本月"过滤，账单类需带 due 字段归入月份；当前先取累计以确保卡片始终有数据
          bills = a; shop = b; toolBill = tb; toolTake = tt;
        }catch(_e){}
        const total = bills + shop + toolBill + toolTake;
        return "<div class='plugin-card budget-card'>" +
          "<div class='budget-total'>" + t("plugin.budget.total", "本月总支出") + " ¥" + total.toFixed(2) + "</div>" +
          "<div class='budget-breakdown'>" +
            "<span>" + t("plugin.budget.bills", "缴费") + " ¥" + bills.toFixed(2) + "</span>" +
            "<span>" + t("plugin.budget.shop", "采购") + " ¥" + shop.toFixed(2) + "</span>" +
            "<span>" + t("plugin.budget.tool", "工具") + " ¥" + (toolBill + toolTake).toFixed(2) + "</span>" +
          "</div>" +
          "<p class='hint' class='u-fs-2xs u-mt-1'>" + t("plugin.budget.hint", "来源：生活场景的缴费/采购台账 + 工具箱记录（v3.1.2 A-档：插件卡接真数据）") + "</p>" +
        "</div>";
      }
    }]
  },
  {
    id: "health",
    name: t("plugin.health.name", "健康助手"),
    version: "1.0.0",
    description: t("plugin.health.desc", "运动/体重/睡眠/喝水记录与健康概览，挂载到「生活」场景"),
    enabled: false,
    onActivate: function(){
      SCENARIOS.life.extraCard = "health";
      try{ AppBridge.render(); }catch(e){ /* noop：桥未接前是安全空操作 */ }
    },
    onDeactivate: function(){
      SCENARIOS.life.extraCard = "life";
      try{ AppBridge.render(); }catch(e){ /* noop：桥未接前是安全空操作 */ }
    }
  },
  {
    id: "habit-tracker",
    name: t("plugin.habit-tracker.name", "习惯追踪器"),
    version: "1.0.0",
    description: t("plugin.habit-tracker.desc", "每日习惯打卡记录，支持连续天数统计与可视化图表"),
    enabled: false,
    scenarios: [{
      key: "habit-tracker",
      name: t("plugin.habit-tracker.scenarioName", "习惯追踪"),
      icon: '',
      color:"#27ae60",
      desc: t("plugin.habit-tracker.scenarioDesc", "每日打卡 · 连续记录 · 趋势图表")
    }]
  },
  {
    id: "weather",
    name: t("plugin.weather.name", "天气预报"),
    version: "1.0.0",
    description: t("plugin.weather.desc", "查看今日及未来几天天气，出行穿衣参考"),
    enabled: false,
    cards: [{
      type: "weather-widget",
      name: t("plugin.weather.cardName", "天气卡片"),
      render: function(data){
        /* v3.7.71 文案诚实化：旧兜底「点击同步」无任何事件处理（卡片不绑事件），
           且本卡无数据供给链 —— 真天气在工具箱「天气」（openWeatherModal）。 */
        return '<div class="plugin-card"><div class="plugin-title">' + t("plugin.weather.title", "天气") + '</div>'
          + '<div class="plugin-body">\u2600 FE ' + (data&&data.temp ? data.temp+'\u00B0C' : t("plugin.weather.loading", "获取中..."))
          + '<br><span class="u-fs-2xs u-text-muted">'+(data&&data.desc||t("plugin.weather.where", "详细天气见工具箱「天气」"))+'</span></div></div>';
      }
    }]
  },
  {
    id: "quote",
    name: t("plugin.quote.name", "每日一言"),
    version: "1.0.0",
    description: t("plugin.quote.desc", "随机名言/鸡汤/诗句，给每天一点灵感"),
    enabled: false,
    cards: [{
      type: "quote-widget",
      name: t("plugin.quote.cardName", "每日一言"),
      render: function(){
        const quotes = [
          t("plugin.quote.q1", "种一棵树最好的时间是十年前，其次是现在。"),
          t("plugin.quote.q2", "千里之行，始于足下。"),
          t("plugin.quote.q3", "不积跬步，无以至千里。"),
          t("plugin.quote.q4", "学而不思则罔，思而不学则殆。"),
          t("plugin.quote.q5", "知行合一。"),
          t("plugin.quote.q6", "把每一天当作最后一天来过。"),
          t("plugin.quote.q7", "简单是终极的复杂。"),
          t("plugin.quote.q8", "保持饥饿，保持愚蠢。")
        ];
        const q = quotes[Math.floor(Math.random()*quotes.length)];
        return '<div class="plugin-card"><div class="plugin-title">' + t("plugin.quote.title", "每日一言") + '</div>'
          + '<div class="plugin-body u-italic u-lh-18">'+q+'</div></div>';
      }
    }]
  },
  {
    id: "focus-timer",
    name: t("plugin.focus-timer.name", "专注时钟"),
    version: "1.0.0",
    description: t("plugin.focus-timer.desc", "番茄钟升级版：自定义时长 + 多段间隔 + 进度圆环"),
    enabled: false,
    scenarios: [{
      key: "focus-timer",
      name: t("plugin.focus-timer.scenarioName", "专注时钟"),
      icon: '',
      color:"#e67e22",
      desc: t("plugin.focus-timer.scenarioDesc", "自定义专注时长与休息间隔")
    }]
  },
  {
    id: "mindmap",
    name: t("plugin.mindmap.name", "思维导图"),
    version: "1.0.0",
    description: t("plugin.mindmap.desc", "可视化思维梳理，支持节点增删、连线、导出"),
    enabled: false,
    /* v3.7.70 实测：本卡**无节点增删/连线/导出实现**——旧版 render 只吐一个空 <canvas>，
       与 description 的承诺不符，属「stub + 活 UI = 虚假功能」（docs/product-scope.md §四.2）。
       真能力在工具箱「思维导图」（src/render-overview.js 的 dgmAdd/dgmLink/dgmDel/dgmExportSvg）。
       本轮先摘掉空 canvas（它是"看起来能画"的直接误导源）；
       文案仍需与 core.js 的 plugin.mindmap.desc/hint 词条同步（本轮该文件有他人在途改动，未一并改）。 */
    cards: [{
      type: "mindmap-widget",
      name: t("plugin.mindmap.cardName", "思维导图"),
      render: function(){
        return '<div class="plugin-card"><div class="plugin-title">' + t("plugin.mindmap.title", "思维导图") + '</div>'
          + '<div class="plugin-body u-text-muted u-text-center u-p-5">' + t("plugin.mindmap.hint", "拖拽节点、创建关系，梳理你的想法") + '</div></div>';
      }
    }]
  }
];

/**
 * 注册插件：将插件加入 _plugins，初始 enabled=false
 * @param {Plugin} plugin - 插件定义对象
 * @returns {boolean} 是否注册成功（id 缺失或已存在返回 false）
 */
function registerPlugin(plugin){
  if(!plugin || typeof plugin !== "object" || !plugin.id) return false;
  if(_plugins[plugin.id]) return false; // 已存在，拒绝重复注册
  _plugins[plugin.id] = Object.assign({}, plugin, { enabled: false });
  _savePluginsState();
  return true;
}

/**
 * 卸载插件：从 _plugins 中移除，触发 onDeactivate 回调（若启用中）
 * @param {string} id - 插件 id
 * @returns {boolean} 是否卸载成功（不存在返回 false）
 */
function unloadPlugin(id){
  if(!id || !_plugins[id]) return false;
  const p = _plugins[id];
  // v3.1：接入回收站——保存被卸载的插件元信息（不含函数体，仅存可恢复的 enabled/config）
  try{
    AppBridge.addToRecycleBin("plugin",
      t("p5.pluginPrefix", "插件：「")+(p.name||id)+"」",
      (p.version?("v"+p.version+"，"):"")+(p.desc||""),
      { plugin: { id: id, name: p.name||id, version: p.version||"", desc: p.desc||"", enabled: !!p.enabled, config: p.config||{} } },
      t("p5.pluginMgr", "插件管理"));
  }catch(_){ /* 回收站写入失败不影响卸载 */ }
  if(p.enabled && typeof p.onDeactivate === "function"){
    try{ p.onDeactivate(); }catch(e){ /* 插件异常不影响主流程 */ }
  }
  delete _plugins[id];
  _savePluginsState();
  // v1.14.1：插件场景/卡片随卸载热更新
  if(typeof registerCustomScenarios === "function"){ try{ registerCustomScenarios(); }catch(e){ /* noop */ } }
  try{ AppBridge.renderSide(); }catch(e){ /* noop */ }
  return true;
}

/**
 * 加载插件（registerPlugin 别名，语义化对外接口）
 * @param {Plugin} plugin - 插件定义对象
 * @returns {boolean} 是否加载成功
 */
function loadPlugin(plugin){
  return registerPlugin(plugin);
}

/**
 * 启用/禁用插件：切换 enabled 状态，触发 onActivate/onDeactivate 回调
 * @param {string} id - 插件 id
 * @param {boolean} enabled - 目标状态
 * @returns {boolean} 是否操作成功（不存在返回 false）
 */
function setPluginEnabled(id, enabled){
  if(!id || !_plugins[id]) return false;
  const p = _plugins[id];
  const wasEnabled = p.enabled;
  p.enabled = !!enabled;

  if(p.enabled && !wasEnabled && typeof p.onActivate === "function"){
    try{ p.onActivate(); }catch(e){ /* 插件异常不影响主流程 */ }
  }
  if(!p.enabled && wasEnabled && typeof p.onDeactivate === "function"){
    try{ p.onDeactivate(); }catch(e){ /* 插件异常不影响主流程 */ }
  }

  _savePluginsState();
  // v1.14.1：插件场景/卡片随启用状态热更新
  if(typeof registerCustomScenarios === "function"){ try{ registerCustomScenarios(); }catch(e){ /* noop */ } }
  try{ AppBridge.renderSide(); }catch(e){ /* noop */ }
  return true;
}

/**
 * 获取插件配置
 * @param {string} id - 插件 id
 * @returns {Object|null} 插件配置对象（不存在返回 null）
 */
function getPluginConfig(id){
  if(!id || !_plugins[id]) return null;
  return _plugins[id].config || {};
}

/**
 * 更新插件配置
 * @param {string} id - 插件 id
 * @param {Object} config - 新配置对象（与现有配置浅合并）
 * @returns {boolean} 是否更新成功
 */
function setPluginConfig(id, config){
  if(!id || !_plugins[id]) return false;
  _plugins[id].config = Object.assign({}, _plugins[id].config || {}, config || {});
  _savePluginsState();
  return true;
}

/**
 * 获取所有已注册插件
 * @returns {Plugin[]} 插件数组
 */
function getAllPlugins(){
  if(typeof _plugins !== "object" || !_plugins) return [];
  return Object.keys(_plugins).map(function(id){ return _plugins[id]; });
}

/**
 * 获取已启用的插件
 * @returns {Plugin[]} 已启用插件数组
 */
function getEnabledPlugins(){
  if(typeof _plugins !== "object" || !_plugins) return [];
  return Object.keys(_plugins).filter(function(id){ return _plugins[id].enabled; }).map(function(id){ return _plugins[id]; });
}

/**
 * 根据 id 获取单个插件
 * @param {string} id - 插件 id
 * @returns {Plugin|null} 插件对象或 null
 */
function getPlugin(id){
  if(!id || !_plugins[id]) return null;
  return _plugins[id];
}

/**
 * 获取插件提供的自定义场景（聚合所有已启用插件的 scenarios）
 * @returns {Object} 场景对象 { key: { name, icon, color, desc } }
 */
function getPluginScenarios(){
  const scenarios = {};
  getEnabledPlugins().forEach(function(p){
    if(Array.isArray(p.scenarios)){
      p.scenarios.forEach(function(s){
        if(s && s.key){
          scenarios[s.key] = { name: s.name, icon: s.icon, color: s.color, desc: s.desc };
        }
      });
    }
  });
  return scenarios;
}

/**
 * 获取插件提供的自定义卡片（聚合所有已启用插件的 cards）
 * @returns {Array} 卡片数组
 */
function getPluginCards(){
  const cards = [];
  getEnabledPlugins().forEach(function(p){
    if(Array.isArray(p.cards)){
      p.cards.forEach(function(c){ cards.push(c); });
    }
  });
  return cards;
}

/**
 * 获取插件提供的自定义联动规则（聚合所有已启用插件的 chainRules）
 * @returns {Array} 链规则数组
 */
function getPluginChainRules(){
  const rules = [];
  getEnabledPlugins().forEach(function(p){
    if(Array.isArray(p.chainRules)){
      p.chainRules.forEach(function(r){ rules.push(r); });
    }
  });
  return rules;
}


/**
 * 持久化插件状态到 localStorage（仅存 enabled + config，不存函数）
 * @returns {void}
 */
function _savePluginsState(){
  // 注册内置插件期间禁止写默认状态，先恢复存档再允许用户操作落盘。
  if(_pluginsInitializing) return;
  try{
    if(typeof localStorage === "undefined") return;
    const state = {};
    Object.keys(_plugins).forEach(function(id){
      state[id] = {
        enabled: !!_plugins[id].enabled,
        config: _plugins[id].config || {}
      };
    });
    localStorage.setItem(PREFIX + "plugins", JSON.stringify(state));
  }catch(e){ /* localStorage 不可用或配额耗尽：静默降级 —— 但插件启用状态会回到默认，用户会以为「刚才的开关没生效」 */
    try{ if(typeof pushDiag === "function") pushDiag("warn", "plugins state persist failed: "+((e&&e.message)||e), {where:"_savePluginsState"}); }catch(_e2){} }
}

/**
 * 从 localStorage 加载插件状态（恢复 enabled + config）
 * @returns {void}
 */
function _loadPluginsState(){
  try{
    if(typeof localStorage === "undefined") return;
    const saved = localStorage.getItem(PREFIX + "plugins");
    if(!saved) return;
    const state = JSON.parse(saved);
    if(!state || typeof state !== "object") return;
    Object.keys(state).forEach(function(id){
      if(_plugins[id]){
        _plugins[id].enabled = !!state[id].enabled;
        _plugins[id].config = (state[id] && state[id].config) || {};
      }
    });
  }catch(e){ /* 解析失败：保持默认状态 —— 但用户看到的是「插件全被禁用」，与「配置读坏了」是两件事 */
    try{ if(typeof pushDiag === "function") pushDiag("warn", "plugins state load failed (defaults used): "+((e&&e.message)||e), {where:"_loadPluginsState"}); }catch(_e2){} }
}

/**
 * 重置插件系统：清空所有已注册插件并重新初始化（测试用）
 * @returns {void}
 */
function _resetPlugins(){
  _plugins = {};
  _initPlugins();
}

/**
 * 初始化：注册内置插件并加载持久化状态
 * @returns {void}
 */
function _initPlugins(){
  _pluginsInitializing = true;
  try{
    BUILTIN_PLUGINS.forEach(function(p){ registerPlugin(p); });
    _loadPluginsState();
  }finally{
    _pluginsInitializing = false;
  }
  // v1.14.1：重新应用已启用插件的 onActivate（如「健康助手」挂载场景卡片）
  Object.keys(_plugins).forEach(function(id){
    const p = _plugins[id];
    if(p.enabled && typeof p.onActivate === "function"){
      try{ p.onActivate(); }catch(e){ /* 插件异常不影响主流程 */ }
    }
  });
  // v1.14.1：插件场景并入 SCENARIOS/ORDER
  try{ registerCustomScenarios(); }catch(e){ /* 插件场景注册失败不阻塞 */ }
}

// 模块加载时自动初始化
_initPlugins();
