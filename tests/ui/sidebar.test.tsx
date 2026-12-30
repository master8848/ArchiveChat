import { describe, expect, mock, test } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarBrowser } from "@/components/layout/SidebarBrowser";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { Project } from "@/types";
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
  selectedChatId = null,
  activeScreen = "chats",
  sidebarTab = "sources",
  onCreateProject = () => {},
  projects: projectsOverride,
  chats: chatsOverride,
  onMoveChatToProject = () => {},
  onDeleteFolder = () => {},
}: {
  drawerExpanded: boolean;
  onToggleDrawer?: () => void;
  selectedChatId?: string | null;
  activeScreen?: ScreenId;
  sidebarTab?: SidebarTabId;
  projects?: Project[];
  chats?: Chat[];
  onMoveChatToProject?: (
    chatId: string,
    targetProject: string,
    targetSource?: string,
    targetProjectId?: string,
    targetWorktree?: string,
  ) => void;
  onDeleteFolder?: (scope: {
    source?: string;
    project?: string;
    projectId?: string;
    label: string;
  }) => void;
  onCreateProject?: (input: {
    name: string;
    parentId?: string | null;
    source?: string;
  }) => void;
}) {
  const savedLists: SavedList[] = [];
  const smartLists: SmartList[] = [];
  const noop = () => {};
  const projects: Project[] = projectsOverride ?? [
    {
      raw: {},
      id: "proj-1",
      name: "legacy-chats",
      worktree: "/tmp/legacy-chats",
      iconColor: null,
      updatedAt: null,
    },
  ];
  return render(
    <SidebarProvider open={drawerExpanded} onOpenChange={noop}>
      <SidebarBrowser
        chats={chatsOverride ?? [chat]}
        savedLists={savedLists}
        smartLists={smartLists}
        activeScreen={activeScreen}
        selectedChatId={selectedChatId}
        sidebarTab={sidebarTab}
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
        onMoveChatToProject={onMoveChatToProject}
        onMoveChatToTag={noop}
        onPruneFolderByClass={noop}
        onDeleteFolderChats={noop}
        onDeleteFolder={onDeleteFolder}
        onCreateProject={onCreateProject}
        projects={projects}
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

  test("highlights exactly one ribbon item for mixed screen and sidebar state", async () => {
    const cases: {
      activeScreen: ScreenId;
      selectedChatId: string | null;
      sidebarTab: SidebarTabId;
      expected: string;
    }[] = [
      {
        activeScreen: "chats",
        selectedChatId: "chat-1",
        sidebarTab: "sources",
        expected: "ribbon-sources",
      },
      {
        activeScreen: "chats",
        selectedChatId: null,
        sidebarTab: "lists",
        expected: "ribbon-search",
      },
      {
        activeScreen: "import",
        selectedChatId: "chat-1",
        sidebarTab: "sources",
        expected: "ribbon-import",
      },
      {
        activeScreen: "lists",
        selectedChatId: "chat-1",
        sidebarTab: "sources",
        expected: "ribbon-lists",
      },
    ];

    for (const entry of cases) {
      const { unmount } = renderSidebar({
        drawerExpanded: true,
        selectedChatId: entry.selectedChatId,
        activeScreen: entry.activeScreen,
        sidebarTab: entry.sidebarTab,
      });
      const activeItems = screen
        .getAllByTestId(/^ribbon-/)
        .filter((el) => el.getAttribute("data-active") === "true");
      expect(activeItems).toHaveLength(1);
      expect(activeItems[0].getAttribute("data-testid")).toBe(entry.expected);
      unmount();
    }
  });

  test("opens folder actions menu without multi-chat markdown export", async () => {
    const user = userEvent.setup();
    renderSidebar({ drawerExpanded: true });

    await user.click(screen.getByRole("button", { name: "OpenCode" }));
    await user.click(screen.getByRole("button", { name: "legacy-chats" }));
    await user.click(
      screen.getByRole("button", { name: "Folder actions for legacy-chats" }),
    );
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByTestId("folder-menu-heading").textContent).toContain(
      "legacy-chats",
    );
    expect(screen.getByText("Delete thinking in folder")).toBeTruthy();
    expect(screen.getByText("Delete all chats in folder")).toBeTruthy();
    expect(screen.getByText("Delete folder")).toBeTruthy();
    expect(screen.getByText("New subproject")).toBeTruthy();
    expect(screen.queryByText(/Export Markdown/i)).toBeNull();
  });

  test("starts collapsed and reveals the selected chat automatically", async () => {
    renderSidebar({ drawerExpanded: true, selectedChatId: "chat-1" });
    await waitFor(() => {
      const row = screen.getByTestId("sidebar-chat-row");
      expect(row.getAttribute("data-active")).toBe("true");
    });
    expect(screen.getByText("Native chat")).toBeTruthy();
  });

  test("renders Claude Code and Codex source icons on sidebar chat rows", async () => {
    const user = userEvent.setup();
    renderSidebar({
      drawerExpanded: true,
      chats: [
        {
          ...chat,
          chat_id: "claude-chat",
          title: "Claude chat",
          source: "claude_code",
          project_name: "legacy-chats",
        },
        {
          ...chat,
          chat_id: "codex-chat",
          title: "Codex chat",
          source: "codex",
          project_name: "legacy-chats",
        },
      ],
    });

    await user.click(screen.getByRole("button", { name: "Claude Code" }));
    await user.click(screen.getByRole("button", { name: "legacy-chats" }));
    const claudeRow = screen
      .getAllByTestId("sidebar-chat-row")
      .find((row) => row.getAttribute("data-chat-id") === "claude-chat");
    expect(claudeRow?.querySelector('[data-source-icon="claude_code"]')).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Claude Code" }));
    await user.click(screen.getByRole("button", { name: "Codex" }));
    await user.click(screen.getByRole("button", { name: "legacy-chats" }));
    const codexRow = screen
      .getAllByTestId("sidebar-chat-row")
      .find((row) => row.getAttribute("data-chat-id") === "codex-chat");
    expect(codexRow?.querySelector('[data-source-icon="codex"]')).toBeTruthy();
  });

  test("collapses all projects and providers from the section heading", async () => {
    const user = userEvent.setup();
    renderSidebar({ drawerExpanded: true });

    expect(screen.queryByTestId("sidebar-chat-row")).toBeNull();
    await user.click(screen.getByRole("button", { name: "OpenCode" }));
    expect(screen.queryByTestId("sidebar-chat-row")).toBeNull();
    await user.click(screen.getByRole("button", { name: "legacy-chats" }));
    expect(screen.getByTestId("sidebar-chat-row")).toBeTruthy();

    await user.click(screen.getByTestId("sidebar-collapse-all"));
    expect(screen.queryByTestId("sidebar-chat-row")).toBeNull();
  });

  test("creates a subproject from the folder actions menu", async () => {
    const onCreateProject = mock(() => {});
    const user = userEvent.setup();
    renderSidebar({ drawerExpanded: true, onCreateProject });

    await user.click(screen.getByRole("button", { name: "OpenCode" }));
    await user.click(screen.getByRole("button", { name: "legacy-chats" }));
    await user.click(
      screen.getByRole("button", { name: "Folder actions for legacy-chats" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "New subproject" }));
    const input = screen.getByTestId("sidebar-new-project-input");
    await user.type(input, "Child project{Enter}");

    expect(onCreateProject).toHaveBeenCalledWith({
      name: "Child project",
      parentId: "proj-1",
      source: "opencode",
    });
  });

  test("nests projects under their parent and reveals chats inside them", async () => {
    const nestedProjects: Project[] = [
      {
        raw: { provenance: { origin: "manual", source: "opencode" } },
        id: "parent-1",
        name: "Parent project",
        worktree: "Parent project",
        parentId: null,
        adapter: "manual",
        iconColor: null,
        updatedAt: null,
      },
      {
        raw: {},
        id: "child-1",
        name: "legacy-chats",
        worktree: "/tmp/legacy-chats",
        parentId: "parent-1",
        adapter: "manual",
        iconColor: null,
        updatedAt: null,
      },
    ];
    renderSidebar({
      drawerExpanded: true,
      selectedChatId: "chat-1",
      projects: nestedProjects,
    });
    await waitFor(() => {
      expect(screen.getByTestId("sidebar-chat-row")).toBeTruthy();
    });
    expect(screen.getByText("Parent project")).toBeTruthy();
    expect(screen.getByText("legacy-chats")).toBeTruthy();
  });

  test("drops a dragged chat into a nested subproject", async () => {
    const user = userEvent.setup();
    const onMoveChatToProject = mock(() => {});
    const parentProject: Project = {
      raw: { provenance: { origin: "manual", source: "opencode" } },
      id: "parent-1",
      name: "Parent project",
      worktree: "Parent project",
      parentId: null,
      adapter: "manual",
      iconColor: null,
      updatedAt: null,
    };
    const childProject: Project = {
      raw: {},
      id: "child-1",
      name: "legacy-chats",
      worktree: "/tmp/legacy-chats",
      parentId: "parent-1",
      adapter: "manual",
      iconColor: null,
      updatedAt: null,
    };
    const parentChat: Chat = {
      ...chat,
      chat_id: "chat-parent",
      source_session_id: "sp",
      title: "Parent chat",
      project_name: "Parent project",
    };
    const { container } = renderSidebar({
      drawerExpanded: true,
      projects: [parentProject, childProject],
      chats: [parentChat, chat],
      onMoveChatToProject,
    });

    await user.click(screen.getByRole("button", { name: "OpenCode" }));
    await user.click(screen.getByRole("button", { name: "Parent project" }));
    const parentRow = screen.getByTestId("sidebar-chat-row");
    const childNode = container.querySelector(
      '[data-project-key="proj:opencode:legacy-chats"]',
    );
    expect(childNode).toBeTruthy();
    fireEvent.dragStart(parentRow);
    fireEvent.dragOver(childNode!);
    fireEvent.drop(childNode!);

    expect(onMoveChatToProject).toHaveBeenCalledTimes(1);
    expect(onMoveChatToProject).toHaveBeenCalledWith(
      "chat-parent",
      "legacy-chats",
      "opencode",
      "child-1",
      "/tmp/legacy-chats",
    );
  });
});
