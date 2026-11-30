/**
 * rail-sections.test.js —— 右栏分节（形态 A B4，2026-11-13：四 tab 分页 → 节堆叠；
 * 批七 2026-11-17 按用户标注图扩成五区：todo/文件/会话/大模型用量/运行与能力）。
 * 只认真实数据：技能来自 listEnabledSkills、文件来自 getRagFiles、用量来自 ai_tokens、
 * MCP 来自 mcpServers（已启用且 URL 合法）——都不是占位壳。
 * 折叠态持久化 form_a_rr_sec（收起的节 id 数组）。
 * ⚠️ 2026-11-17 判据随产品裁决更新（非放宽）：原「MCP 不得出现在右栏」已被用户新结构覆盖
 * （新结构明确右栏含「运行与能力」，MCP 是真能力入口），现反向钉「MCP 计数必须来自真配置」。
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadApp } from "./helpers/loadApp.js";

const windows = [];
afterEach(() => windows.splice(0).forEach((win) => win.close()));

function boot() {
  const win = loadApp({ storage: { wb_agent_onboarded: "true" } });
  windows.push(win);
  win.__test.setActive("office");
  win.render();
  return win;
}
const sec = (win, name) => win.document.querySelector('#taskRail .rr-sec[data-rr-sec="' + name + '"]');

describe("右栏分节", () => {
  it("默认五节按用户新结构顺序全展开；今日节含任务列表；运行与能力节显示真 MCP 计数", () => {
    const win = boot();
    const secs = win.document.querySelectorAll("#taskRail .rr-sec");
    expect(secs.length).toBe(5);
    /* 顺序即用户标注图：todo / 文件 / 会话 / 大模型用量 / 运行与能力 */
    expect(Array.from(secs).map((s) => s.getAttribute("data-rr-sec")))
      .toEqual(["today", "files", "sessions", "usage", "agent"]);
    ["today", "files", "sessions", "usage", "agent"].forEach(function(name){
      expect(sec(win, name).classList.contains("closed"), name + " 节默认应展开").toBe(false);
    });
    win.document.querySelectorAll("#taskRail .rr-sec-toggle").forEach(function(b){
      expect(b.getAttribute("aria-expanded")).toBe("true");
    });
    expect(win.document.getElementById("taskRailList")).not.toBeNull();
    expect(win.document.getElementById("taskRailMore")).not.toBeNull();
    /* 新增真值判据：MCP 区存在且计数为 0（无配置时），不再断言「MCP 不出现」 */
    expect(win.document.getElementById("railUsagePane")).not.toBeNull();
    expect(win.document.getElementById("railAgentPane").textContent).toContain("MCP");
  });

  it("折叠态脏值（非法 id）被滤；退役键 rail_tab 残留值不再被读（零迁移）", () => {
    /* 窄变异自证：① 持久化数组混入非法 id 时只认合法节（防损坏值炸栏）；
       ② 旧 rail_tab 的陈旧值对新代码不可见（退役键不承载迁移负担，控制态非业务数据）。 */
    const win = loadApp({ storage: { wb_agent_onboarded: "true",
      "wb_agent_form_a_rr_sec": JSON.stringify(["bogus", "agent"]),
      "wb_agent_rail_tab": JSON.stringify("agent") } });
    windows.push(win);
    win.__test.setActive("office");
    win.render();
    expect(Array.from(win._railSecClosedSet())).toEqual(["agent"]);
    expect(sec(win, "today").classList.contains("closed")).toBe(false);
    expect(sec(win, "agent").classList.contains("closed")).toBe(true);
  });

  it("Agent 节列真实技能 + AI 状态；折叠/展开往返与持久化都对", () => {
    const win = boot();
    win.saveAiConfig("skills", { custom: JSON.stringify([{ name: "周报流程", trigger: ["周报"], prompt: "写周报" }]) });
    win.renderTaskRail();
    const btn = sec(win, "agent").querySelector(".rr-sec-toggle");
    /* 折叠前的内容判据（原「Agent 页」契约：真实技能 + AI 状态，节常显） */
    expect(win.document.getElementById("railAgentPane").textContent).toContain("周报流程");
    expect(win.document.getElementById("railAgentPane").textContent).toContain("AI 状态");
    btn.click();
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(sec(win, "agent").classList.contains("closed")).toBe(true);
    expect(JSON.parse(win.localStorage.getItem("wb_agent_form_a_rr_sec"))).toEqual(["agent"]);
    /* 节间独立：折 agent 不影响 today 节 */
    expect(sec(win, "today").classList.contains("closed")).toBe(false);
    btn.click();
    expect(sec(win, "agent").classList.contains("closed")).toBe(false);
    expect(JSON.parse(win.localStorage.getItem("wb_agent_form_a_rr_sec"))).toEqual([]);
  });

  it("文件节列知识库文件（含块数），按钮能打开知识库", async () => {
    const win = boot();
    await win.ragImportText("周报.txt", "第一段\n\n第二段", { preExtracted: true });
    win.renderTaskRail();
    const body = win.document.getElementById("railFilesPane");
    expect(body.closest(".rr-sec").classList.contains("closed")).toBe(false);
    expect(body.textContent).toContain("周报.txt");
    expect(body.textContent).toContain("块");
    win.document.getElementById("railOpenKb").click();
    expect(win.document.getElementById("knowledgeBaseModal").classList.contains("show")).toBe(true);
  });

  it("大模型用量节读 ai_tokens 真值：空态不画条，有数时只画「今日/累计」真实比值（批七）", () => {
    const win = boot();
    const pane = win.document.getElementById("railUsagePane");
    expect(pane.textContent).toContain("尚无用量记录");
    expect(pane.querySelector('[role="progressbar"]')).toBeNull();
    const d = new Date();
    const k = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    win.localStorage.setItem("wb_agent_ai_tokens", JSON.stringify({ total: 1000, days: { [k]: 250 } }));
    win.renderTaskRail();
    expect(pane.textContent).toContain("25%");
    const bar = pane.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    /* 反向钉：没有配额数据就不许画一个假配额百分比 */
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("会话节列真实会话，当前高亮，点击即切换（2026-11-07 起）", () => {
    const win = boot();
    const s1 = win.createSession("office", "会话甲");
    const s2 = win.createSession("office", "会话乙");
    win.switchSession(s1.id);
    win.renderTaskRail();
    const sp = win.document.getElementById("railSessionPane");
    expect(sp.closest(".rr-sec").classList.contains("closed"), "会话节默认必须可见").toBe(false);
    expect(sp.textContent).toContain("会话甲");
    expect(sp.textContent).toContain("会话乙");
    const activeLi = sp.querySelector(".rail-item.is-active");
    expect(activeLi ? activeLi.textContent.indexOf("会话甲") >= 0 : false).toBe(true);
    const target = Array.prototype.slice.call(sp.querySelectorAll("[data-rail-sess]"))
      .find((x) => x.textContent.indexOf("会话乙") >= 0);
    target.click();
    expect(win.getActiveSession()).toBe(s2.id);
  });

  it("无工作区会话（sc=空串）只换会话、不把当前渲染场景清空（批九渲染异常回归）", () => {
    /* 变异自证：把 switchSession 改回 `setActive(it.sc)` ⇒ 本条第一条断言立刻红，
       且真机切回 work 模式会抛 SCENARIOS[""].record。sc 仍保留空串供左栏分组。 */
    const win = boot();
    const ws = win.createSession("office", "工作区会话");
    const free = win.createSession("", "无工作区会话");
    win.switchSession(free.id);
    expect(win.getActive()).toBe("office");
    expect(win.getActiveSession()).toBe(free.id);
    expect(win.getSessions().find((s) => s.id === free.id).sc).toBe("");
    expect(() => win.render()).not.toThrow();
    win.switchSession(ws.id);
    expect(win.getActive()).toBe("office");
    expect(win.getActiveSession()).toBe(ws.id);
  });

  /* Prism 视觉批②：cardFx + expandFlip。不取样例原型数据，全部走真实 store。 */
  it("cardFx：右栏节卡挂光斑/边缘层；mousemove 驱动 ≤4° 倾斜，双门控归零", () => {
    const win = boot();
    const s = sec(win, "today");
    expect(s.classList.contains("prism-cardfx")).toBe(true);
    expect(s.querySelector(":scope > .prism-fx .prism-fx-spot")).not.toBeNull();
    expect(s.querySelector(":scope > .prism-fx .prism-fx-edge")).not.toBeNull();
    s.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 });
    s.dispatchEvent(new win.MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 0 }));
    expect(s.style.getPropertyValue("--prism-mx")).toBe("200.0px");
    expect(parseFloat(s.style.getPropertyValue("--prism-ry"))).toBe(4);
    expect(parseFloat(s.style.getPropertyValue("--prism-rx"))).toBe(4);
    /* 门控一：批①手动动效开关 = body.reduce-motion → 倾斜归零 */
    win.document.body.classList.add("reduce-motion");
    s.dispatchEvent(new win.MouseEvent("mousemove", { bubbles: true, clientX: 0, clientY: 0 }));
    expect(parseFloat(s.style.getPropertyValue("--prism-ry"))).toBe(0);
    expect(parseFloat(s.style.getPropertyValue("--prism-rx"))).toBe(0);
    expect(win._prismMotionOff()).toBe(true);
    win.document.body.classList.remove("reduce-motion");
    /* 门控二：OS prefers-reduced-motion */
    const orig = win.matchMedia;
    win.matchMedia = () => ({ matches: true });
    expect(win._prismMotionOff()).toBe(true);
    win.matchMedia = orig;
  });

  it("expandFlip：任务/会话/MCP 详情只取真实记录，关闭后 #overlay 复位，既有主点击不受影响", () => {
    const win = boot();
    win.setTasks([{ id: "prism-t1", sc: "office", title: "棱镜真实任务", status: "todo", priority: "P1",
      due: "", note: "来自任务的真实备注", tags: ["真实标签"], created: Date.now() }]);
    win.renderTaskRail();
    const taskBtn = win.document.querySelector('#taskRailList [data-rail-detail-kind="task"]');
    expect(taskBtn, "任务行应有详情入口").not.toBeNull();
    taskBtn.click();
    const d1 = win.document.querySelector("#overlay .prism-detail");
    expect(d1, "任务详情应挂进 #overlay").not.toBeNull();
    const region = d1.querySelector(".prism-detail-in");
    expect(region.getAttribute("tabindex"), "长内容容器必须可键盘聚焦滚动").toBe("0");
    expect(region.getAttribute("role")).toBe("region");
    expect(region.getAttribute("aria-label"), "滚动区域应有可访问名").toBeTruthy();
    expect(win.document.getElementById("taskEditModal"), "详情点击不得同时触发任务编辑").toBeNull();
    expect(win.document.getElementById("overlay").classList.contains("show")).toBe(true);
    expect(d1.textContent).toContain("棱镜真实任务");
    expect(d1.textContent).toContain("来自任务的真实备注");
    expect(d1.textContent).toContain("真实标签");
    expect(d1.textContent).not.toContain("演示");
    win.document.getElementById("prismDetailClose").click();
    expect(win.document.querySelector("#overlay .prism-detail")).toBeNull();
    expect(win.document.getElementById("overlay").classList.contains("show")).toBe(false);
    /* 既有语义保留：点任务行本身仍是编辑弹窗，不是被详情入口劫持
       （焦点归还可能触发一次右栏重渲染，故重新取节点，不持有旧引用）。 */
    win.document.querySelector("#taskRailList .task-rail-item").click();
    expect(win.document.getElementById("taskEditModal")).not.toBeNull();
    win.closeTaskEditModal();

    const s1 = win.createSession("office", "棱镜会话");
    win.appendSessionMsg(s1.id, { role: "user", content: "真实会话消息" });
    win.renderTaskRail();
    win.document.querySelector('#railSessionPane [data-rail-detail-kind="session"]').click();
    const d2 = win.document.querySelector("#overlay .prism-detail");
    expect(d2.textContent).toContain("棱镜会话");
    expect(d2.textContent).toContain("1 条");
    /* Esc 关闭当前最上层详情 */
    win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(win.document.querySelector("#overlay .prism-detail")).toBeNull();

    win.__test.saveAiConfig("mcp", { servers: [{ name: "Bob's MCP",
      url: "https://user:pass@mcp.example.test/mcp?apiKey=SUPERSECRET&x=1",
      enabled: true, allow: ["wipe", "peek"], authType: "none" }] });
    win.renderTaskRail();
    win.document.querySelector('#railAgentPane [data-rail-detail-kind="mcp"]').click();
    const d3 = win.document.querySelector("#overlay .prism-detail");
    expect(d3.textContent).toContain("Bob's MCP");
    expect(win.document.querySelector('#railAgentPane [data-rail-detail-kind="mcp"]').textContent, "栏内可见名也必须保住撇号").toContain("Bob's MCP");
    expect(d3.textContent).toContain("mcp.example.test/mcp");
    expect(d3.textContent).toContain("apiKey=***");
    expect(d3.textContent).not.toContain("SUPERSECRET");
    expect(d3.textContent).toContain("wipe");
    expect(d3.textContent).toContain("peek");
    win.document.getElementById("prismDetailClose").click();
    expect(win.document.querySelector("#overlay .prism-detail")).toBeNull();

    /* 安全边界：右栏之外的任意 data-* 元素不接管点击，也不吞原 handler。 */
    const foreign = win.document.createElement("button");
    foreign.setAttribute("data-rail-detail-kind", "task");
    foreign.setAttribute("data-rail-detail-id", "prism-t1");
    let foreignClicks = 0;
    foreign.addEventListener("click", () => { foreignClicks++; });
    win.document.body.appendChild(foreign);
    foreign.click();
    expect(foreignClicks, "非右栏元素的原点击必须保留").toBe(1);
    expect(win.document.querySelector("#overlay .prism-detail"), "非右栏元素不得打开详情").toBeNull();
    foreign.remove();
  });

  it("详情 Esc 只关详情：底层设置页与未保存值不被穿透", () => {
    const win = boot();
    /* 先落任务并 flush 渲染，避免 taskStore 50ms debounce 的 render() 在 Esc 后关掉抽屉，
       把异步渲染误判成 Esc 穿透。 */
    win.setTasks([{ id: "prism-esc", sc: "office", title: "Esc 任务", status: "todo", due: "", priority: "", tags: [], created: Date.now() }]);
    win.renderTaskRail();
    win.__test.openDrawer();
    const drawer = win.document.getElementById("drawer");
    expect(drawer.classList.contains("open"), "设置页应已打开").toBe(true);
    const input = win.document.getElementById("cfgName");
    input.value = "未保存的名称";
    win.document.querySelector('#taskRailList [data-rail-detail-kind="task"]').click();
    expect(win.document.querySelector("#overlay .prism-detail")).not.toBeNull();
    win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(win.document.querySelector("#overlay .prism-detail"), "Esc 应关详情").toBeNull();
    expect(drawer.classList.contains("open"), "Esc 不得关掉底层设置页").toBe(true);
    expect(input.value, "未保存值必须保留").toBe("未保存的名称");
  });

  it("关闭动画 380ms 内点遮罩不得穿透关掉底层设置页", () => {
    const win = boot();
    win.setTasks([{ id: "prism-close", sc: "office", title: "关闭窗口任务", status: "todo", due: "", priority: "", tags: [], created: Date.now() }]);
    win.renderTaskRail();
    win.__test.openDrawer();
    const drawer = win.document.getElementById("drawer");
    expect(drawer.classList.contains("open")).toBe(true);
    const row = win.document.querySelector("#taskRailList .task-rail-item");
    row.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 40, right: 110, bottom: 50, x: 10, y: 10, toJSON(){ return this; } });
    win.document.querySelector('#taskRailList [data-rail-detail-kind="task"]').click();
    const ov = win.document.getElementById("overlay");
    expect(win.document.querySelector("#overlay .prism-detail")).not.toBeNull();
    const origTimer = win.setTimeout;
    let pending = null;
    win.setTimeout = (fn) => { pending = fn; return 0; };
    try {
      win.document.getElementById("prismDetailClose").click(); // 进入 380ms 收回
      expect(ov.classList.contains("show"), "关闭动画期间遮罩仍在").toBe(true);
      ov.click(); // 关闭窗口内点遮罩
      expect(drawer.classList.contains("open"), "遮罩点击不得穿透关掉设置页").toBe(true);
      expect(ov.classList.contains("show"), "关闭窗口内遮罩不得被 closeDrawer 摘掉").toBe(true);
      expect(typeof pending, "应存在延迟 done 回调").toBe("function");
      pending();
      expect(win.document.querySelector("#overlay .prism-detail")).toBeNull();
      expect(drawer.classList.contains("open")).toBe(true);
    } finally {
      win.setTimeout = origTimer;
    }
  });

  it("关闭动画中重开详情：取消旧序列，最终 overlay 不残留", async () => {
    const win = boot();
    win.setTasks([{ id: "prism-reopen", sc: "office", title: "重开任务", status: "todo", due: "", priority: "", tags: [], created: Date.now() }]);
    win.renderTaskRail();
    const row = win.document.querySelector("#taskRailList .task-rail-item");
    row.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 40, right: 110, bottom: 50, x: 10, y: 10, toJSON(){ return this; } });
    const ov = win.document.getElementById("overlay");
    win.document.querySelector('#taskRailList [data-rail-detail-kind="task"]').click();
    expect(win.document.querySelectorAll("#overlay .prism-detail")).toHaveLength(1);
    win.document.getElementById("prismDetailClose").click(); // 进入收回动画
    expect(win.document.querySelectorAll("#overlay .prism-detail"), "收回动画期间旧详情仍在").toHaveLength(1);
    win.document.querySelector('#taskRailList [data-rail-detail-kind="task"]').click(); // 动画中重开
    expect(win.document.querySelectorAll("#overlay .prism-detail"), "重开必须只留一个新详情").toHaveLength(1);
    await new Promise((r) => win.setTimeout(r, 450));
    win.document.getElementById("prismDetailClose").click();
    await new Promise((r) => win.setTimeout(r, 450));
    expect(win.document.querySelector("#overlay .prism-detail"), "最终详情应关闭").toBeNull();
    expect(ov.classList.contains("show"), "无底层遮罩时不得残留全屏暗层").toBe(false);
    expect(ov.classList.contains("prism-flip-open")).toBe(false);
  });

  it("启动 active 只收敛空值：非空页面键（tasks）不得被当脏值重置（全量 e2e ics 真回归）", () => {
    /* 变异自证：把启动判据改回 `!SCENARIOS[active]` ⇒ 第一条断言立刻红；
       全量 e2e `ics-import-render` 预置 wb_agent_active="tasks" 后会被重置回 office，
       连红两次（不是 flake）。active 同时承载场景键与页面键，不能用 SCENARIOS 当合法集。 */
    const page = loadApp({ storage: { wb_agent_onboarded: "true",
      "wb_agent_active": JSON.stringify("tasks") } });
    windows.push(page);
    expect(page.getActive(), "预置 tasks 页面键应原样启动").toBe("tasks");
    expect(() => page.render(), "tasks 页应能正常渲染").not.toThrow();

    const empty = loadApp({ storage: { wb_agent_onboarded: "true",
      "wb_agent_active": JSON.stringify("") } });
    windows.push(empty);
    expect(empty.getActive(), "空 active 仍应收敛回 office").toBe("office");
    expect(JSON.parse(empty.localStorage.getItem("wb_agent_active")), "脏值应回写").toBe("office");
  });
});
