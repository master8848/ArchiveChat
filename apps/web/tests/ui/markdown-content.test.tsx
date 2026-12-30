import { describe, expect, test } from "bun:test";
import { render, screen, waitFor } from "@testing-library/react";

import { MarkdownContent } from "@/components/workspace/MarkdownContent";

const content = [
  "# Heading One",
  "",
  "This is **bold** text.",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| Alpha | 1 |",
  "",
  "Inline math: $$E=mc^2$$.",
  "",
  "$$",
  "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
  "$$",
].join("\n");

describe("MarkdownContent", () => {
  test("renders markdown heading, bold text, table, and LaTeX", async () => {
    const { container } = render(<MarkdownContent content={content} />);

    expect(screen.getByRole("heading", { name: "Heading One" })).toBeTruthy();
    expect(container.querySelector('[data-streamdown="strong"]')?.textContent).toBe("bold");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText("Alpha")).toBeTruthy();

    await waitFor(() => {
      expect(container.querySelector(".katex")).not.toBeNull();
    });
    expect(container.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector(".katex-display")).not.toBeNull();
  });
});
