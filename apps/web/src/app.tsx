import { Route, Router, createAsync, query, redirect } from "@solidjs/router";
import { TooltipProvider, ShortcutsProvider, Spinner } from "@andesine/components";
import { Component, ErrorBoundary, ParentComponent, Suspense, Show } from "solid-js";
import { NotificationsProvider } from "./context/notifications";
import { LayoutProvider } from "./context/layout";
import AuthLayout from "./routes/auth";
import EmailPage from "./routes/auth/email";
import SignInPage from "./routes/auth/sign-in";
import SignUpPage from "./routes/auth/sign-up";
import InvitePage from "./routes/invite";
import NewWorkspacePage from "./routes/new-workspace";
import WorkspaceLayout from "./routes/[[workspaceID]]";
import HomePage from "./routes/[[workspaceID]]/[...slug]";
import { authClient } from "./lib/client";
import { getRequestEvent } from "solid-js/web";
import { appendRedirectTo, normalizeRedirectTo } from "./lib/auth-redirect";
import { validateWorkspaceID } from "./lib/validate";

const getCurrentUrl = (): string => {
  if (typeof window !== "undefined") {
    return window.location.href;
  }
  const event = getRequestEvent();
  return event?.request.url ?? "";
};

const rootRedirectQuery = query(async () => {
  try {
    const urlStr = getCurrentUrl();

    if (!urlStr) {
      return { success: true };
    }

    const { data } = await authClient.getSession();
    const url = new URL(urlStr);
    const isAuthRoute = url.pathname.startsWith("/auth");
    const isInviteRoute = url.pathname.startsWith("/invite");
    const isNewWorkspaceRoute = url.pathname.startsWith("/new-workspace");
    const workspaceID = url.pathname.split("/")[1] || "";
    const isAddAccount = url.searchParams.get("addAccount") === "true";
    const redirectTo = normalizeRedirectTo(url.searchParams.get("redirectTo"));

    if (!data?.session) {
      if (!isAuthRoute && !isInviteRoute) {
        throw redirect(appendRedirectTo("/auth/sign-in", redirectTo));
      }

      return { success: true };
    } else {
      const { currentWorkspaceID } = data.user;

      if (isAuthRoute && isAddAccount) {
        return { success: true };
      }

      if (isInviteRoute || isNewWorkspaceRoute) {
        return { success: true };
      }

      if (redirectTo) {
        throw redirect(redirectTo);
      }

      if (workspaceID && validateWorkspaceID(workspaceID)) {
        return { success: true };
      }

      if (!currentWorkspaceID) {
        throw redirect(`/new-workspace`);
      }

      if (currentWorkspaceID) {
        throw redirect(`/${currentWorkspaceID}`);
      }
    }

    return { success: true };
  } catch (error) {
    if (error instanceof Response && error.status >= 300 && error.status < 400) {
      throw error;
    }
    console.error("Root redirect query failed", error);
    return { success: true };
  }
}, "root-redirect");

const AppFallback: Component = () => (
  <div class="flex h-full w-full items-center justify-center">
    <div class="flex flex-col items-center gap-3">
      <Spinner class="h-8 w-8" />
      <span class="text-sm text-gray-500">Loading...</span>
    </div>
  </div>
);

const ErrorFallback: Component<{ error: unknown }> = (props) => (
  <div class="flex h-full w-full items-center justify-center">
    <div class="flex flex-col items-center gap-3 max-w-sm px-4 text-center">
      <div class="h-12 w-12 i-lucide:x-circle text-red-500" />
      <span class="text-lg font-medium">Something went wrong</span>
      <span class="text-sm text-gray-500">
        {props.error instanceof Error ? props.error.message : "Please try refreshing the page"}
      </span>
      <button
        class="mt-2 rounded-lg bg-gray-900 px-4 py-2 text-sm text-white dark:bg-white dark:text-gray-900"
        onClick={() => window.location.reload()}
      >
        Refresh page
      </button>
    </div>
  </div>
);

const RootLayout: ParentComponent = (props) => {
  createAsync(() => rootRedirectQuery(), { deferStream: true });

  return (
    <TooltipProvider>
      <ShortcutsProvider>
        <NotificationsProvider>
          <LayoutProvider>
            <ErrorBoundary fallback={(err) => <ErrorFallback error={err} />}>
              <Suspense fallback={<AppFallback />}>{props.children}</Suspense>
            </ErrorBoundary>
          </LayoutProvider>
        </NotificationsProvider>
      </ShortcutsProvider>
    </TooltipProvider>
  );
};

interface AppProps {
  url?: string;
}

const App = (props: AppProps) => {
  return (
    <Router url={props.url} root={RootLayout}>
      <Route path="/auth" component={AuthLayout}>
        <Route path="/sign-in" component={SignInPage} />
        <Route path="/sign-up" component={SignUpPage} />
        <Route path="/email" component={EmailPage} />
      </Route>
      <Route path="/invite" component={InvitePage} />
      <Route path="/new-workspace" component={NewWorkspacePage} />
      <Route path="/:workspaceID" component={WorkspaceLayout}>
        <Route path="/" component={HomePage} />
        <Route path="/*slug" component={HomePage} />
      </Route>
    </Router>
  );
};

export default App;
