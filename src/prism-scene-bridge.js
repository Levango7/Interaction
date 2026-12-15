// ===== Prism Layer (Prism 层·场景桥) =====
/* ---------- 场景桥：把工坊自己的能力登记给宿主内核 ----------
 * 背景：工坊的场景能力（任务 CRUD、资料库、记录、搜索、报表…）实现在**页面里**，
 *      操作的是页面自己的 localStorage。若要让 Agent 内核用上它们，有两条路：
 *        ① 把工坊数据迁移进内核 —— 用户数据要搬迁、旧工具要重写，风险最高；
 *        ② **让内核来调用页面里的工具** —— 数据原地不动，工具不重写。
 *      本块是第 ② 条的页面侧实现：
 *        - 采集场景工具描述：直接复用 ai-tools.js 里已有的 TOOLS schema，**不手写第二份**；
 *        - 通过 preload 暴露的 prismDesktop 登记给桌面宿主；
 *        - 接收宿主发来的调用请求，用**既有的** execToolAuto 执行。
 *      边界：本块**不改任何既有工具的行为**，只做「登记 + 代执行」。
 *      破坏性工具标记 requiresApproval ⇒ 由**内核的审批闸门**把关（内核绑定参数哈希），
 *      页面侧不再做第二道确认（双重确认对 toC 用户是噪音，且内核那道更强）。
 */
/* PR-014（2026-12-15 裁定）：进 agent 工具面的是 14 项。
 * sql_query（sql.js 内存库、无持久）与 draw_svg（Design 画布构件）留在宿主 UI，
 * 不进内核工具面 —— 与 ROADMAP §2.1 第 12/16 行「落地位置」栏一致。 */
const PRISM_SCENE_TOOL_NAMES = [
  "create_task","list_tasks","complete_task","update_task","delete_task",
  "add_record","list_records","add_feature_record","search","query_overview",
  "export_data","generate_report","render_chart","generate_doc"
];
/* 破坏性 / 写入类 → 交内核审批 */
const PRISM_SCENE_NEED_APPROVAL = [
  "create_task","update_task","delete_task","add_record","add_feature_record",
  "generate_doc","export_data"
];
/* 只读类 → 允许内核并行派发 */
const PRISM_SCENE_READ_ONLY = [
  "list_tasks","list_records","query_overview","search"
];

function prismSceneToolSpecs(){
  try{
    if (!Array.isArray(TOOLS)) return [];
    return TOOLS.filter(function(t){
      return t && t.function && PRISM_SCENE_TOOL_NAMES.indexOf(t.function.name) >= 0;
    }).map(function(t){
      return {
        name: t.function.name,
        description: t.function.description || "",
        parameters: t.function.parameters || { type:"object", properties:{} },
        requiresApproval: PRISM_SCENE_NEED_APPROVAL.indexOf(t.function.name) >= 0,
        readOnly: PRISM_SCENE_READ_ONLY.indexOf(t.function.name) >= 0
      };
    });
  }catch(e){
    return [];
  }
}

async function prismExecSceneTool(name, args){
  try{
    const out = await execToolAuto(name, args || {});
    return { content: typeof out === "string" ? out : JSON.stringify(out) };
  }catch(e){
    return {
      content: JSON.stringify({ ok:false, msg:(e && e.message) || String(e) }),
      isError:true
    };
  }
}

(function initPrismSceneBridge(){
  const host = window.prismDesktop;
  if (!host || typeof host.registerSceneTools !== "function") return;
  try{
    host.registerSceneTools(prismSceneToolSpecs());
    if (typeof host.onSceneToolRequest === "function"){
      host.onSceneToolRequest(function(req){
        const id = req && req.id;
        prismExecSceneTool(req && req.name, req && req.args).then(function(res){
          if (typeof host.sceneToolResult === "function"){
            host.sceneToolResult(id, res.content, res.isError === true);
          }
        });
      });
    }
  }catch(e){
    /* 宿主桥缺失时静默降级：工坊照常可用，只是不与内核联动 */
  }
})();
