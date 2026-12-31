import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { AppShell } from './components/layout/AppShell';
import {
  AnalyticsPage,
  ChatsPage,
  ControlPage,
  ImportPage,
  ListsPage,
  SettingsPage,
} from './routes/pages';
import {
  validateChatsSearch,
  validateImportSearch,
  validateSettingsSearch,
  validateWorkspaceChatSearch,
  validateWorkspaceSearch,
} from './routes/search';
import { isSidebarTabId } from './routes/workspace';
import { AppControllerProvider } from './state/app-controller';

function RootLayout() {
  return (
    <AppControllerProvider>
      <AppShell />
    </AppControllerProvider>
  );
}

function WorkspaceLayout() {
  return <Outlet />;
}

function RootNotFound() {
  return (
    <Navigate
      to="/app/$sidebarTab/viewer/search"
      params={{ sidebarTab: 'sources' }}
      replace
    />
  );
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: RootNotFound,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/search',
      params: { sidebarTab: 'sources' },
      replace: true,
    });
  },
});

const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app/$sidebarTab',
  beforeLoad: ({ params }) => {
    if (!isSidebarTabId(params.sidebarTab)) {
      throw redirect({
        to: '/app/$sidebarTab/viewer/search',
        params: { sidebarTab: 'sources' },
        replace: true,
      });
    }
  },
  component: WorkspaceLayout,
});

const workspaceIndexRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: '/',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/search',
      params,
      replace: true,
    });
  },
});

const workspaceSearchRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'viewer/search',
  validateSearch: validateWorkspaceSearch,
  component: ChatsPage,
});

const workspaceChatRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'viewer/chat/$chatId',
  validateSearch: validateWorkspaceChatSearch,
  component: ChatsPage,
});

const workspaceListsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'viewer/lists',
  component: ListsPage,
});

const workspaceImportRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: 'viewer/import',
  validateSearch: validateImportSearch,
  component: ImportPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: validateSettingsSearch,
  component: SettingsPage,
});

const controlRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/control',
  component: ControlPage,
});

const analyticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/analytics',
  component: AnalyticsPage,
});

// Legacy routes kept as redirects so existing bookmarks and open browser tabs
// continue to resolve after the workspace route migration.
const legacyChatsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats',
  validateSearch: validateChatsSearch,
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/search',
      params: { sidebarTab: 'sources' },
      search: search.tab ? { tab: search.tab } : {},
      replace: true,
    });
  },
});

const legacyChatDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats/$chatId',
  validateSearch: validateChatsSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/chat/$chatId',
      params: { sidebarTab: 'sources', chatId: params.chatId },
      search: search.message ? { message: search.message } : {},
      replace: true,
    });
  },
});

const legacyListsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lists',
  beforeLoad: () => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/lists',
      params: { sidebarTab: 'lists' },
      replace: true,
    });
  },
});

const legacyImportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/import',
  validateSearch: validateImportSearch,
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/app/$sidebarTab/viewer/import',
      params: { sidebarTab: 'sources' },
      search: search.tab ? { tab: search.tab } : {},
      replace: true,
    });
  },
});

const legacyStorageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/storage',
  beforeLoad: () => {
    throw redirect({
      to: '/settings',
      search: { tab: 'storage' },
      replace: true,
    });
  },
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  workspaceRoute.addChildren([
    workspaceIndexRoute,
    workspaceSearchRoute,
    workspaceChatRoute,
    workspaceListsRoute,
    workspaceImportRoute,
  ]),
  settingsRoute,
  controlRoute,
  analyticsRoute,
  legacyChatsRoute,
  legacyChatDetailRoute,
  legacyListsRoute,
  legacyImportRoute,
  legacyStorageRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: false,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
