import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Chat, Message, Part } from "@/types/vault";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  Message as ChatMessage,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { MessageRow } from "@/components/workspace/MessageRow";
import { ChatReader } from "@/components/workspace/ChatReader";
import { useReaderState } from "@/components/workspace/useReaderState";

describe("shadcn chat primitives", () => {
  test("renders a message scroller transcript with Message and Bubble", () => {
    render(
      <MessageScrollerProvider defaultScrollPosition="start">
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <MessageScrollerItem messageId="m1" scrollAnchor>
                <ChatMessage>
                  <MessageContent>
                    <MessageHeader>You</MessageHeader>
                    <Bubble variant="secondary">
                      <BubbleContent>Hello from shadcn</BubbleContent>
                    </Bubble>
                    <MessageFooter>Ready</MessageFooter>
                  </MessageContent>
                </ChatMessage>
              </MessageScrollerItem>
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>,
    );

    expect(screen.getByRole("region", { name: "Messages" })).toBeTruthy();
    expect(screen.getByRole("log")).toBeTruthy();
    expect(screen.getByText("Hello from shadcn")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(
      document
        .querySelector('[data-slot="message-scroller-item"]')
        ?.getAttribute("data-message-id"),
    ).toBe("m1");
  });

  test("renders MessageRow with shadcn message structure and actions", async () => {
    const onCopyMessage = mock(() => {});
    const onToggleMenu = mock(() => {});
    const onCloseMenu = mock(() => {});
    const onStartEditPart = mock(() => {});
    const onDeleteMessage = mock(() => {});
    const user = userEvent.setup();
    const part: Part = {
      part_id: "p1",
      class: "text",
      state: "live",
      raw_bytes: 12,
      compressed_bytes: 12,
      content: "Hello **world**",
    };
    const message: Message = {
      message_id: "m1",
      role: "user",
      timestamp: "2026-01-01T00:00:00.000Z",
      parts: [part],
    };

    render(
      <MessageRow
        msg={message}
        chatId="c1"
        chatTitle="Test chat"
        sourceLabel="Claude Code"
        alignRight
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
        onToggleMenu={onToggleMenu}
        onCloseMenu={onCloseMenu}
        onSetListPickerMode={() => {}}
        onChangeNewListName={() => {}}
        onCopyMessage={onCopyMessage}
        onStartEditPart={onStartEditPart}
        onCancelEditPart={() => {}}
        onSaveEditPart={() => {}}
        onChangePartDraft={() => {}}
        onToggleBlock={() => {}}
        onPrunePart={() => {}}
        onPurgePart={() => {}}
        onAddToList={() => {}}
        onCreateListAndAdd={() => {}}
        onDeleteMessage={onDeleteMessage}
      />,
    );

    expect(screen.getByText("You")).toBeTruthy();
    expect(document.querySelector('[data-slot="message"]')).toBeTruthy();
    expect(
      document.querySelector('[data-slot="bubble"]')?.getAttribute("data-variant"),
    ).toBe("chat");

    await user.click(screen.getByTestId("msg-copy-btn-m1"));
    expect(onCopyMessage).toHaveBeenCalledWith("m1", [part]);

    await user.click(screen.getByTestId("msg-menu-btn-m1"));
    expect(onToggleMenu).toHaveBeenCalledWith("m1");

    await user.click(screen.getByTestId("msg-edit-btn-m1"));
    expect(onStartEditPart).toHaveBeenCalledWith("p1", "Hello **world**");

    await user.click(
      screen.getByRole("menuitem", { name: "Delete message permanently…" }),
    );
    expect(onDeleteMessage).toHaveBeenCalledWith("c1", "m1");
  });

  test("renders ChatReader inside a MessageScroller transcript", async () => {
    const onCopyText = mock(() => {});
    const user = userEvent.setup();
    const part: Part = {
      part_id: "p1",
      class: "text",
      state: "live",
      raw_bytes: 12,
      compressed_bytes: 12,
      content: "Hello from the transcript",
    };
    const chat: Chat = {
      chat_id: "c1",
      title: "Reader test",
      source: "claude_code",
      source_session_id: "s1",
      project_name: "legacy-chats",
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
          parts: [part],
        },
      ],
    };
    const noop = () => {};

    function ReaderHarness() {
      const reader = useReaderState();
      return (
        <ChatReader
          selectedChat={chat}
          chats={[chat]}
          reader={reader}
          chatLayout="aligned"
          savedLists={[]}
          highlightMessageId={null}
          onBackToList={noop}
          onChangeTokens={noop}
          onToggleHidden={noop}
          onRenameProject={noop}
          onPrunePart={noop}
          onPurgePart={noop}
          onPruneChatByClass={noop}
          onRenameChat={noop}
          onUpdateChatTags={noop}
          onUpdateChatNote={noop}
          onEditPartContent={noop}
          onExportChat={noop}
          onCopyMessage={noop}
          onCopyText={onCopyText}
          onAddToList={noop}
          onCreateListAndAdd={noop}
        />
      );
    }

    render(<ReaderHarness />);

    expect(screen.getByRole("region", { name: "Messages" })).toBeTruthy();
    expect(screen.getByText("Reader test")).toBeTruthy();
    expect(screen.getByTestId("reader-chat-storage")).toBeTruthy();
    await user.click(screen.getByTestId("reader-project-path-copy"));
    expect(onCopyText).toHaveBeenCalledWith("legacy-chats", "Copied path");
    expect(screen.getByText("You")).toBeTruthy();
    expect(
      document.querySelector('[data-message-id="m1"]')?.getAttribute("data-scroll-anchor"),
    ).toBe("true");
  });
});
