import { describe, expect, mock, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SettingsScreen } from "@/components/screens/SettingsScreen";

function renderSettings(activeTab: "general" | "storage" | "export" = "general") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(["retention"], { settings: { days: 7 } });
  queryClient.setQueryData(["library-stats"], { dbSizeBytes: 0 });
  const onSelectTab = mock(() => {});
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsScreen
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        theme="dark"
        onChangeTheme={() => {}}
        themePreset="luma"
        onChangeThemePreset={() => {}}
        accent="moss"
        onChangeAccent={() => {}}
        themeRadius="small"
        onChangeThemeRadius={() => {}}
        railSide="left"
        onChangeRailSide={() => {}}
        chatLayout="stacked"
        onChangeChatLayout={() => {}}
        chats={[]}
        onTriggerExport={() => {}}
      />
    </QueryClientProvider>,
  );
  return { onSelectTab };
}

describe("SettingsScreen search", () => {
  test("filters settings across sections and jumps to a result", async () => {
    const user = userEvent.setup();
    const { onSelectTab } = renderSettings();

    const input = screen.getByTestId("settings-search-input");
    await user.type(input, "dark");

    expect(screen.getByTestId("settings-search-result-setting-row-appearance")).toBeTruthy();
    expect(screen.queryByTestId("settings-tab-storage")).toBeNull();

    await user.clear(input);
    await user.type(input, "prune");
    expect(
      screen.getByTestId("settings-search-result-setting-row-prune-thinking-blocks"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("settings-search-result-setting-row-prune-tool-output"),
    ).toBeTruthy();

    await user.click(
      screen.getByTestId("settings-search-result-setting-row-prune-thinking-blocks"),
    );
    expect(onSelectTab).toHaveBeenCalledWith("storage");
    expect((input as HTMLInputElement).value).toBe("");
  });
});
