import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Message, Part } from "@/types/vault";
import { MessageRow } from "@/components/workspace/MessageRow";
import {
  buildStyledChatHtml,
  renderMarkdownToStyledHtml,
} from "@/utils/clipboard";

function makePart(overrides: Partial<Part> & Pick<Part, "part_id" | "class">): Part {
  return {
    state: "live",
    raw_bytes: 42,
    compressed_bytes: 42,
    content: "",
    ...overrides,
  };
}

describe("trace styling and copy variants", () => {
  test("renders styled markdown with inline document styles", () => {
    const html = renderMarkdownToStyledHtml(
      [
        "# Title",
        "",
        "Some **bold** and `code` with [link](https://example.com).",
        "",
        "```ts",
        "const answer = 42;",
        "```",
        "",
        "| Name | Value |",
        "| --- | ---: |",
        "| A | 1 |",
        "",
        "- one",
        "- two",
      ].join("\n"),
    );

    expect(html).toContain("<h1 style=");
    expect(html).toContain("font-weight:600");
    expect(html).toContain("<table style=");
    expect(html).toContain("<pre style=");
    expect(html).toContain("<a href=\"https://example.com\"");
    expect(html).toContain("<ul style=");
    expect(html).not.toContain("<script");
  });

  test("escapes raw HTML in styled markdown output", () => {
    const html = renderMarkdownToStyledHtml("<script>alert(1)</script> **ok**");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<strong");
  });

  test("builds styled chat document html from messages", () => {
    const html = buildStyledChatHtml({
      chat_id: "c1",
      title: "Doc chat",
      source: "claude_code",
      source_session_id: "s1",
      project_name: "proj",
      batch_id: "b1",
      import_tags: [],
      created_at: "2026-01-01T00:00:00.000Z",
      imported_at: "2026-01-01T00:00:00.000Z",
      tier: "live",
      hidden: false,
      trashed: false,
      pinned: false,
      has_ascii: false,
      ascii_ratio: 0,
      messages: [
        {
          message_id: "m1",
          role: "user",
          timestamp: "2026-01-01T00:00:00.000Z",
          parts: [makePart({ part_id: "p1", class: "text", content: "Hi there" })],
        },
      ],
    });
    expect(html).toContain("Doc chat");
    expect(html).toContain("Hi there");
    expect(html).toContain("font-family:");
  });

  test("collapses thinking and tool blocks by default and exposes copy variants", async () => {
    const onCopyMessage = mock(() => {});
    const onCopyMessageMarkdown = mock(() => {});
    const onCopyMessageStyled = mock(() => {});
    const user = userEvent.setup();
    const parts: Part[] = [
      makePart({
        part_id: "p1",
        class: "thinking",
        content: "I should inspect the lockfile first.",
      }),
      makePart({
        part_id: "p2",
        class: "tool_call",
        tool_name: "bash",
        content: "pnpm install --frozen-lockfile",
      }),
      makePart({
        part_id: "p3",
        class: "tool_output",
        tool_name: "bash",
        content: "ERR_PNPM_OUTDATED_LOCKFILE",
      }),
      makePart({
        part_id: "p4",
        class: "text",
        content: "Run pnpm install locally.",
      }),
    ];
    const message: Message = {
      message_id: "m1",
      role: "assistant",
      timestamp: "2026-01-01T00:00:00.000Z",
      parts,
    };

    render(
      <MessageRow
        msg={message}
        chatId="c1"
        chatTitle="Test chat"
        sourceLabel="Claude Code"
        alignRight={false}
        highlightMessageId={null}
        findQuery=""
        showThinking
        showTools
        showAsciiHint
        savedLists={[]}
        expandedBlocks={{}}
        editingPartId={null}
        partDraft=""
        copiedMsgId={null}
        menuOpen
        listPickerMode={null}
        newListName=""
        menuRef={{ current: null }}
        onToggleMenu={() => {}}
        onCloseMenu={() => {}}
        onSetListPickerMode={() => {}}
        onChangeNewListName={() => {}}
        onCopyMessage={onCopyMessage}
        onCopyMessageMarkdown={onCopyMessageMarkdown}
        onCopyMessageStyled={onCopyMessageStyled}
        onStartEditPart={() => {}}
        onCancelEditPart={() => {}}
        onSaveEditPart={() => {}}
        onChangePartDraft={() => {}}
        onToggleBlock={() => {}}
        onPrunePart={() => {}}
        onPurgePart={() => {}}
        onAddToList={() => {}}
        onCreateListAndAdd={() => {}}
      />,
    );

    expect(screen.queryByText("I should inspect the lockfile first.")).toBeNull();
    expect(screen.getByRole("button", { name: /Activity/ })).toBeTruthy();
    expect(document.querySelectorAll('[data-slot="trace-collapsible-content"]').length).toBe(
      0,
    );

    await user.click(screen.getByRole("menuitem", { name: "Copy as text" }));
    expect(onCopyMessage).toHaveBeenCalledWith("m1", parts);

    await user.click(screen.getByRole("menuitem", { name: "Copy as Markdown" }));
    expect(onCopyMessageMarkdown).toHaveBeenCalledWith("m1", parts);

    await user.click(screen.getByRole("menuitem", { name: "Copy with styling" }));
    expect(onCopyMessageStyled).toHaveBeenCalledWith("m1", parts);
  });
});
