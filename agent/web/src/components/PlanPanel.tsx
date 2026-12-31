import type { Plan } from "../lib/types.js";
import { Icon } from "./Icon.js";
import { InspectorSection } from "./InspectorSection.js";

export function PlanPanel({ plan }: { plan: Plan | null }) {
  const steps = plan?.steps ?? [];
  const done = steps.filter((step) => step.status === "done").length;
  const percent = steps.length ? Math.round((done / steps.length) * 100) : 0;

  return (
    <InspectorSection
      id="plan"
      title="执行计划"
      count={steps.length > 0 ? done + "/" + steps.length : undefined}
    >
      {steps.length === 0 ? (
        <p className="inspector-empty">
          Agent 还没有给出计划。让它先拆步骤，执行过程会显示在这里。
        </p>
      ) : (
        <>
          <div className="plan-progress" aria-hidden="true">
            <span style={{ width: percent + "%" }} />
          </div>
          <ol className="plan-steps">
            {steps.map((step) => (
              <li key={step.id} className={"plan-step status-" + step.status}>
                <span className="step-marker">
                  {step.status === "done" ? (
                    <Icon name="check" size={12} />
                  ) : step.status === "failed" ? (
                    <Icon name="x" size={12} />
                  ) : (
                    <span className="step-dot" />
                  )}
                </span>
                <span className="step-copy">
                  <span className="step-title">{step.title}</span>
                  {step.note && <span className="step-note">{step.note}</span>}
                  {step.doneWhen && (
                    <span className="step-note">完成条件：{step.doneWhen}</span>
                  )}
                  {step.status === "done" && !step.doneWhen && (
                    <span className="step-note">未声明完成条件</span>
                  )}
                  {step.status === "done" &&
                    step.evidence &&
                    step.evidence.length > 0 && (
                      <span className="step-note">
                        证据：{step.evidence.map((item) => item.tool).join(" · ")}
                      </span>
                    )}
                  {step.status === "done" && step.evidenceMissing && (
                    <span className="step-note">无工具证据（模型自称完成）</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </InspectorSection>
  );
}
