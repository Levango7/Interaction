import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dropdown, type DropdownOption } from "../src/components/Dropdown.js";

const options: DropdownOption[] = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta" },
  { id: "c", label: "Gamma" },
  { id: "d", label: "Delta", disabled: true },
];

function Harness({ onChange }: { onChange: (id: string) => void }) {
  const [value, setValue] = useState("b");
  return (
    <Dropdown
      ariaLabel="测试下拉"
      options={options}
      value={value}
      onChange={(id) => {
        setValue(id);
        onChange(id);
      }}
    />
  );
}

describe("Dropdown 键盘可访问性", () => {
  it("ArrowDown 打开并聚焦选中项；方向键/Home/End 跳过 disabled 并循环；Enter 选中并归还焦点", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const trigger = screen.getByRole("button", { name: "测试下拉：Beta" });
    trigger.focus();

    await user.keyboard("{ArrowDown}");
    const listbox = await screen.findByRole("listbox", { name: "测试下拉" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(within(listbox).getByRole("option", { name: "Beta" })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(within(listbox).getByRole("option", { name: "Gamma" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(within(listbox).getByRole("option", { name: "Alpha" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(within(listbox).getByRole("option", { name: "Gamma" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(within(listbox).getByRole("option", { name: "Alpha" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(within(listbox).getByRole("option", { name: "Gamma" })).toHaveFocus();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).toHaveBeenCalledWith("c");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent("Gamma");
    expect(trigger).toHaveAttribute("aria-label", "测试下拉：Gamma");
  });

  it("ArrowUp 打开时聚焦最后一个可用项；Esc 关闭并把焦点还给触发器", async () => {
    const user = userEvent.setup();
    render(<Harness onChange={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "测试下拉：Beta" });
    trigger.focus();

    await user.keyboard("{ArrowUp}");
    const listbox = await screen.findByRole("listbox", { name: "测试下拉" });
    expect(within(listbox).getByRole("option", { name: "Gamma" })).toHaveFocus();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});
