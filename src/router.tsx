import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
} from '@tanstack/react-router';
import { AppShell } from './components/layout/AppShell';
import {
  ChatsPage,
  ImportPage,
  ListsPage,
  SettingsPage,
  StoragePage,
} from './routes/pages';
import {
  validateChatsSearch,
  validateImportSearch,
  validateSettingsSearch,
} from './routes/search';
import { AppControllerProvider } from './state/app-controller';

function RootLayout() {
  return (
    <AppControllerProvider>
      <AppShell />
    </AppControllerProvider>
  );
}

function RootNotFound() {
  return <Navigate to="/chats" replace />;
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: RootNotFound,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <Navigate to="/chats" replace />,
});

const chatsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats',
  validateSearch: validateChatsSearch,
  component: ChatsPage,
});

const chatDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats/$chatId',
  validateSearch: validateChatsSearch,
  component: ChatsPage,
});

const listsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/lists',
  component: ListsPage,
});

const importRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/import',
  validateSearch: validateImportSearch,
  component: ImportPage,
});

const storageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/storage',
  component: StoragePage,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: validateSettingsSearch,
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  chatsRoute,
  chatDetailRoute,
  listsRoute,
  importRoute,
  storageRoute,
  settingsRoute,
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
