import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AccentPicker } from "@/components/ui/accent-picker";

describe("AccentPicker", () => {
  test("marks the active accent and emits the selected one", async () => {
    const onChange = mock(() => {});
    const user = userEvent.setup();
    render(<AccentPicker value="ember" onChange={onChange} />);

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(6);
    expect(screen.getByRole("radio", { name: "Ember" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("radio", { name: "Lagoon" }).getAttribute("aria-checked")).toBe(
      "false",
    );

    await user.click(screen.getByRole("radio", { name: "Lagoon" }));
    expect(onChange).toHaveBeenCalledWith("lagoon");
  });
});
