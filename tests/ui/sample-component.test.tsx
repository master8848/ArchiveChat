import { useState } from "react";
import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

function Counter({ initial = 0, step = 1 }: { initial?: number; step?: number }) {
  const [count, setCount] = useState(initial);
  return (
    <div>
      <p aria-live="polite">Count: {count}</p>
      <button type="button" onClick={() => setCount((value) => value + step)}>
        Increment
      </button>
      <button type="button" onClick={() => setCount(initial)}>
        Reset
      </button>
    </div>
  );
}

describe("sample React component", () => {
  test("renders initial state", () => {
    render(<Counter initial={3} />);
    expect(screen.getByText("Count: 3")).toBeTruthy();
  });

  test("handles increment and reset interactions", async () => {
    const user = userEvent.setup();
    render(<Counter initial={3} step={2} />);

    await user.click(screen.getByRole("button", { name: "Increment" }));
    expect(screen.getByText("Count: 5")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText("Count: 3")).toBeTruthy();
  });
});
