import { describe, expect, mock, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarBrowser } from "@/components/layout/SidebarBrowser";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { Chat, RailSide, SavedList, ScreenId, SidebarTabId, SmartList } from "@/types/vault";

const chat: Chat = {
  chat_id: "chat-1",
  title: "Native chat",
  source: "opencode",
  source_session_id: "s1",
  project_name: "legacy-chats",
  batch_id: "b1",
  import_tags: ["radix"],
  created_at: "2026-01-01T00:00:00.000Z",
  imported_at: "2026-01-01T00:00:00.000Z",
  tier: "live",
  hidden: false,
  trashed: false,
  pinned: false,
  has_ascii: false,
  ascii_ratio: 0,
  messages: [],
};

function renderSidebar({
  drawerExpanded,
  onToggleDrawer = () => {},
}: {
  drawerExpanded: boolean;
  onToggleDrawer?: () => void;
}) {
  const savedLists: SavedList[] = [];
  const smartLists: SmartList[] = [];
  const noop = () => {};
  return render(
    <SidebarProvider open={drawerExpanded} onOpenChange={noop}>
      <SidebarBrowser
        chats={[chat]}
        savedLists={savedLists}
        smartLists={smartLists}
        activeScreen={"chats" as ScreenId}
        selectedChatId={null}
        sidebarTab={"sources" as SidebarTabId}
        onChangeSidebarTab={noop}
        drawerExpanded={drawerExpanded}
        onToggleDrawer={onToggleDrawer}
        railSide={"left" as RailSide}
        onSelectScreen={noop}
        onOpenChat={noop}
        onOpenAllChats={noop}
        onOpenCommandPalette={noop}
        onApplySmartList={noop}
        onFilterByTag={noop}
        onRenameProject={noop}
        onMoveChatToProject={noop}
        onMoveChatToTag={noop}
        onPruneFolderByClass={noop}
        onExportFolderMarkdown={noop}
      />
    </SidebarProvider>,
  );
}

describe("shadcn Sidebar integration", () => {
  test("renders expanded sidebar with ribbon and footer actions", async () => {
    const onToggleDrawer = mock(() => {});
    const user = userEvent.setup();
    renderSidebar({ drawerExpanded: true, onToggleDrawer });

    expect(screen.getByTestId("sidebar-browser")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Sidebar views" })).toBeTruthy();
    expect(screen.getByTestId("sidebar-ribbon")).toBeTruthy();
    expect(screen.getByTestId("nav-settings")).toBeTruthy();
    expect(screen.getByTestId("nav-command-palette")).toBeTruthy();
    expect(screen.getByText("ChatVault")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(onToggleDrawer).toHaveBeenCalledTimes(1);
  });

  test("renders collapsed rail with SidebarMenuButton navigation", async () => {
    const onToggleDrawer = mock(() => {});
    const user = userEvent.setup();
    renderSidebar({ drawerExpanded: false, onToggleDrawer });

    expect(screen.getByTestId("sidebar-rail")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sources" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(onToggleDrawer).toHaveBeenCalledTimes(1);
  });
});
