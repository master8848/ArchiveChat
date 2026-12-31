import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Message, Part } from "@/types/vault";
import {
  groupConsecutiveActivityMessages,
  mapSessionDetailToMessages,
} from "@/state/vault";
import { MessageRow } from "@/components/workspace/MessageRow";

function makePart(overrides: Partial<Part> & Pick<Part, "part_id" | "class">): Part {
  return {
    state: "live",
    raw_bytes: 20,
    compressed_bytes: 20,
    content: "",
    ...overrides,
  };
}

function assistantMessage(id: string, parts: Part[]): Message {
  return {
    message_id: id,
    role: "assistant",
    timestamp: "2026-01-01T00:00:00.000Z",
    parts,
  };
}

describe("consecutive activity grouping", () => {
  test("merges consecutive activity-only assistant steps and a trailing text step", () => {
    const messages: Message[] = [
      {
        message_id: "u1",
        role: "user",
        timestamp: "2026-01-01T00:00:00.000Z",
        parts: [makePart({ part_id: "u1:text", class: "text", content: "status?" })],
      },
      assistantMessage("a1", [
        makePart({ part_id: "a1:think", class: "thinking", content: "check git" }),
        makePart({ part_id: "a1:call", class: "tool_call", tool_name: "shell" }),
        makePart({ part_id: "a1:out", class: "tool_output", tool_name: "shell" }),
      ]),
      assistantMessage("a2", [
        makePart({ part_id: "a2:think", class: "thinking", content: "check log" }),
        makePart({ part_id: "a2:call", class: "tool_call", tool_name: "shell" }),
        makePart({ part_id: "a2:out", class: "tool_output", tool_name: "shell" }),
      ]),
      assistantMessage("a3", [
        makePart({ part_id: "a3:think", class: "thinking", content: "summarize" }),
        makePart({ part_id: "a3:text", class: "text", content: "Git is up to date." }),
      ]),
    ];

    const grouped = groupConsecutiveActivityMessages(messages);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.message_id).toBe("u1");
    const merged = grouped[1];
    expect(merged?.message_id).toBe("a1");
    expect(merged?.source_message_ids).toEqual(["a1", "a2", "a3"]);
    expect(merged?.parts).toHaveLength(8);
    expect(merged?.part_message_ids?.["a3:text"]).toBe("a3");
    expect(merged?.parts.at(-1)?.class).toBe("text");
  });

  test("does not pull later activity across an earlier visible text reply", () => {
    const messages: Message[] = [
      assistantMessage("a1", [
        makePart({ part_id: "a1:think", class: "thinking", content: "answer" }),
        makePart({ part_id: "a1:text", class: "text", content: "First answer" }),
      ]),
      assistantMessage("a2", [
        makePart({ part_id: "a2:call", class: "tool_call", tool_name: "shell" }),
      ]),
    ];

    const grouped = groupConsecutiveActivityMessages(messages);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.message_id).toBe("a1");
    expect(grouped[1]?.message_id).toBe("a2");
    expect(grouped[1]?.source_message_ids).toBeUndefined();
  });

  test("merges OpenCode-style multi-step assistant messages in mapped transcripts", () => {
    const detail = {
      payload: {},
      session: {},
      title: "Git latest changes check",
      updatedAt: 1_700_000_000_000,
      events: [],
      branches: [],
      messages: [
        {
          raw: {},
          _type: "message" as const,
          id: "u1",
          role: "user",
          model: null,
          timestamp: 1_700_000_000_000,
          cost: null,
          tokens: null,
          parts: [{ type: "text", text: "Can you check if git is latest?" }],
        },
        {
          raw: {},
          _type: "message" as const,
          id: "a1",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_001_000,
          cost: null,
          tokens: null,
          parts: [
            { type: "reasoning", text: "Let me check git status." },
            {
              type: "tool",
              name: "shell",
              state: { input: { command: "git status" }, output: "clean" },
            },
          ],
        },
        {
          raw: {},
          _type: "message" as const,
          id: "a2",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_002_000,
          cost: null,
          tokens: null,
          parts: [
            { type: "reasoning", text: "Let me check the remote." },
            {
              type: "tool",
              name: "shell",
              state: { input: { command: "git fetch" }, output: "up to date" },
            },
          ],
        },
        {
          raw: {},
          _type: "message" as const,
          id: "a3",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_003_000,
          cost: null,
          tokens: null,
          parts: [{ type: "text", text: "Everything is up to date." }],
        },
      ],
    };

    const mapped = mapSessionDetailToMessages(detail as never);
    expect(mapped.messages).toHaveLength(2);
    expect(mapped.messages[1]?.source_message_ids).toEqual(["a1", "a2", "a3"]);
    expect(mapped.messages[1]?.parts.map((part) => part.class)).toEqual([
      "thinking",
      "tool_call",
      "tool_output",
      "thinking",
      "tool_call",
      "tool_output",
      "text",
    ]);
  });

  test("aggregates cleanup omitted counts across grouped messages without placeholder parts", () => {
    const detail = {
      payload: {},
      session: {},
      title: "Cleaned chat",
      updatedAt: 1_700_000_000_000,
      events: [],
      branches: [],
      messages: [
        {
          raw: {},
          _type: "message" as const,
          id: "u1",
          role: "user",
          model: null,
          timestamp: 1_700_000_000_000,
          cost: null,
          tokens: null,
          parts: [{ type: "text", text: "Fix the build" }],
        },
        {
          raw: { vendorMeta: { cleanupOmitted: { reasoning: 1, toolCalls: 2 } } },
          _type: "message" as const,
          id: "a1",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_001_000,
          cost: null,
          tokens: null,
          parts: [],
        },
        {
          raw: { vendorMeta: { cleanupOmitted: { reasoning: 1, toolCalls: 1 } } },
          _type: "message" as const,
          id: "a2",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_002_000,
          cost: null,
          tokens: null,
          parts: [],
        },
        {
          raw: { vendorMeta: { cleanupOmitted: { reasoning: 1 } } },
          _type: "message" as const,
          id: "a3",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_003_000,
          cost: null,
          tokens: null,
          parts: [{ type: "text", text: "Fixed." }],
        },
      ],
    };

    const mapped = mapSessionDetailToMessages(detail as never);
    expect(mapped.messages).toHaveLength(2);
    const merged = mapped.messages[1]!;
    expect(merged.source_message_ids).toEqual(["a1", "a2", "a3"]);
    expect(merged.parts.map((part) => part.content)).toEqual(["Fixed."]);
    expect(merged.omitted).toEqual({ thinking: 3, toolCalls: 3 });
  });

  test("folds legacy cleanup placeholder text parts into omitted counts", () => {
    const detail = {
      payload: {},
      session: {},
      title: "Legacy cleaned chat",
      updatedAt: 1_700_000_000_000,
      events: [],
      branches: [],
      messages: [
        {
          raw: {},
          _type: "message" as const,
          id: "a1",
          role: "assistant",
          model: null,
          timestamp: 1_700_000_001_000,
          cost: null,
          tokens: null,
          parts: [
            {
              type: "text",
              text: "[reasoning omitted]",
              vendorMeta: { cleanup: "drop_reasoning" },
            },
            {
              type: "text",
              text: "[tool call dropped: bash]",
              vendorMeta: { cleanup: "drop_tool_call" },
            },
            { type: "text", text: "[tool call dropped: bash]" },
            { type: "text", text: "Final answer" },
          ],
        },
      ],
    };

    const mapped = mapSessionDetailToMessages(detail as never);
    expect(mapped.messages).toHaveLength(1);
    expect(mapped.messages[0]?.parts.map((part) => part.content)).toEqual(["Final answer"]);
    expect(mapped.messages[0]?.omitted).toEqual({ thinking: 1, toolCalls: 2 });
  });

});

describe("grouped activity row", () => {
  test("renders one activity group and keeps per-message prune and delete targets", async () => {
    const onPrunePart = mock(() => {});
    const onDeleteMessage = mock(() => {});
    const user = userEvent.setup();
    const message: Message = {
      message_id: "m1",
      role: "assistant",
      timestamp: "2026-01-01T00:00:00.000Z",
      parts: [
        makePart({ part_id: "p1", class: "thinking", content: "first thought" }),
        makePart({ part_id: "p2", class: "tool_call", tool_name: "shell", content: "{}" }),
        makePart({ part_id: "p3", class: "thinking", content: "second thought" }),
        makePart({ part_id: "p4", class: "tool_output", tool_name: "shell", content: "ok" }),
      ],
      source_message_ids: ["m1", "m2"],
      part_message_ids: { p1: "m1", p2: "m1", p3: "m2", p4: "m2" },
    };

    render(
      <MessageRow
        msg={message}
        chatId="c1"
        chatTitle="Test chat"
        sourceLabel="OpenCode"
        alignRight={false}
        highlightMessageId={null}
        findQuery=""
        showThinking
        showTools
        savedLists={[]}
        expandedBlocks={{ "group:m1": true }}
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
        onCopyMessage={() => {}}
        onStartEditPart={() => {}}
        onCancelEditPart={() => {}}
        onSaveEditPart={() => {}}
        onChangePartDraft={() => {}}
        onToggleBlock={() => {}}
        onPrunePart={onPrunePart}
        onPurgePart={() => {}}
        onAddToList={() => {}}
        onCreateListAndAdd={() => {}}
        onDeleteMessage={onDeleteMessage}
      />,
    );

    const activityButton = screen.getByRole("button", { name: /Activity/ });
    expect(activityButton.textContent).toContain("4 items");
    expect(activityButton.textContent).toContain("2 tools (shell)");
    expect(activityButton.textContent).toContain("2 thinking");
    const dropButtons = screen.getAllByRole("button", { name: "Drop" });
    await user.click(dropButtons[2]!);
    expect(onPrunePart).toHaveBeenCalledWith("m2", message.parts[2]);

    await user.click(screen.getByRole("menuitem", { name: "Delete message permanently…" }));
    expect(onDeleteMessage).toHaveBeenCalledWith("c1", ["m1", "m2"]);
  });

  test("renders a single omitted summary for a cleaned message", () => {
    const message: Message = {
      message_id: "m1",
      role: "assistant",
      timestamp: "2026-01-01T00:00:00.000Z",
      parts: [
        makePart({ part_id: "p1", class: "text", content: "Final answer" }),
      ],
      omitted: { thinking: 1, toolCalls: 4 },
    };

    render(
      <MessageRow
        msg={message}
        chatId="c1"
        chatTitle="Test chat"
        sourceLabel="Pi"
        alignRight={false}
        highlightMessageId={null}
        findQuery=""
        showThinking
        showTools
        savedLists={[]}
        expandedBlocks={{}}
        editingPartId={null}
        partDraft=""
        copiedMsgId={null}
        menuOpen={false}
        listPickerMode={null}
        newListName=""
        menuRef={{ current: null }}
        onToggleMenu={() => {}}
        onCloseMenu={() => {}}
        onSetListPickerMode={() => {}}
        onChangeNewListName={() => {}}
        onCopyMessage={() => {}}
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

    const summary = screen.getByTestId("omitted-summary-m1");
    expect(summary.textContent).toBe("1 thinking · 4 tool calls omitted");
    expect(screen.queryByText(/\[reasoning omitted\]/)).toBeNull();
    expect(screen.queryByText(/\[tool call dropped/)).toBeNull();
  });

  test("renders an omitted-only message with just the count summary", () => {
    const message: Message = {
      message_id: "m2",
      role: "assistant",
      timestamp: "2026-01-01T00:00:00.000Z",
      parts: [],
      omitted: { thinking: 2, toolCalls: 3 },
    };

    render(
      <MessageRow
        msg={message}
        chatId="c1"
        chatTitle="Test chat"
        sourceLabel="Pi"
        alignRight={false}
        highlightMessageId={null}
        findQuery=""
        showThinking
        showTools
        savedLists={[]}
        expandedBlocks={{}}
        editingPartId={null}
        partDraft=""
        copiedMsgId={null}
        menuOpen={false}
        listPickerMode={null}
        newListName=""
        menuRef={{ current: null }}
        onToggleMenu={() => {}}
        onCloseMenu={() => {}}
        onSetListPickerMode={() => {}}
        onChangeNewListName={() => {}}
        onCopyMessage={() => {}}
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

    expect(screen.getByTestId("omitted-summary-m2").textContent).toBe(
      "2 thinking · 3 tool calls omitted",
    );
  });
});
