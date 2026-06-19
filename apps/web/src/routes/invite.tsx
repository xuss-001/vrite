import { Component, createMemo, createSignal, onMount, Match, Switch, Show } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import { authClient, client } from "#web/lib/client";
import { Button, Spinner } from "@andesine/components";
import { appendRedirectTo } from "#web/lib/auth-redirect";
import { ORPCError } from "@orpc/client";

const InvitePage: Component = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [status, setStatus] = createSignal<
    | "loading"
    | "success"
    | "already-accepted"
    | "already-member"
    | "was-removed"
    | "error"
  >("loading");
  const [errorMessage, setErrorMessage] = createSignal("Something went wrong");
  const [workspaceName, setWorkspaceName] = createSignal<string | null>(null);
  const [workspaceID, setWorkspaceID] = createSignal<string | null>(null);
  const redirectTarget = createMemo(() => `${location.pathname}${location.search}${location.hash}`);
  const signInLink = createMemo(() => appendRedirectTo("/auth/sign-in", redirectTarget()));
  const switchAccountLink = createMemo(() =>
    appendRedirectTo("/auth/sign-in?addAccount=true", redirectTarget())
  );
  const canSwitchAccount = createMemo(
    () =>
      errorMessage().includes("Sign in with that account") ||
      errorMessage().includes("authenticated") ||
      errorMessage().includes("must be authenticated")
  );

  const getErrorMessage = (error: unknown): string => {
    if (error instanceof ORPCError) {
      return error.message || "Failed to accept invite";
    }
    if (error instanceof Error) {
      return error.message || "Failed to accept invite";
    }
    return "Failed to accept invite";
  };

  onMount(async () => {
    const params = new URLSearchParams(location.search);
    const token = params.get("token");

    if (!token) {
      setErrorMessage("Invalid invite link");
      setStatus("error");
      return;
    }

    try {
      const { data } = await authClient.getSession();

      if (!data?.session) {
        navigate(signInLink(), { replace: true });
        return;
      }

      const result = await client.memberships.acceptInvite({ token });

      try {
        await authClient.getSession({});
      } catch {
        // Ignore session refresh errors
      }

      setWorkspaceName(result.workspaceName);
      setWorkspaceID(result.workspaceID);

      if (result.alreadyMember) {
        setStatus("already-member");
      } else if (result.alreadyAccepted) {
        setStatus("already-accepted");
        setTimeout(() => navigate(`/${result.workspaceID}/`), 1600);
      } else {
        setStatus("success");
        setTimeout(() => navigate(`/${result.workspaceID}/`), 1600);
      }
    } catch (error) {
      const message = getErrorMessage(error);
      setErrorMessage(message);

      if (message.includes("have been removed")) {
        setStatus("was-removed");
      } else {
        setStatus("error");
      }
    }
  });

  const goToHome = () => {
    navigate("/", { replace: true });
  };

  const goToWorkspace = () => {
    if (workspaceID()) {
      navigate(`/${workspaceID()}/`, { replace: true });
    }
  };

  return (
    <div class="flex h-full w-full items-center justify-center">
      <div class="flex flex-col items-center gap-4 text-center max-w-sm px-4">
        <Switch>
          <Match when={status() === "loading"}>
            <Spinner class="h-12 w-12" />
            <span class="text-lg font-medium">Checking your invite...</span>
          </Match>
          <Match when={status() === "success"}>
            <div class="h-12 w-12 i-lucide:check-circle text-green-500" />
            <span class="text-lg font-medium">Invite accepted!</span>
            <span class="text-sm text-gray-400 dark:text-gray-500">
              <Show when={workspaceName()} fallback="Redirecting to your workspace...">
                {(name) => <>Redirecting you to {name()}...</>}
              </Show>
            </span>
          </Match>
          <Match when={status() === "already-accepted"}>
            <div class="h-12 w-12 i-lucide:check-circle text-blue-500" />
            <span class="text-lg font-medium">Already a member</span>
            <span class="text-sm text-gray-400 dark:text-gray-500">
              <Show when={workspaceName()} fallback="Redirecting to your workspace...">
                {(name) => <>You've already joined {name()}. Redirecting...</>}
              </Show>
            </span>
          </Match>
          <Match when={status() === "already-member"}>
            <div class="h-12 w-12 i-lucide:users text-blue-500" />
            <span class="text-lg font-medium">Already a member</span>
            <span class="text-sm text-gray-400 dark:text-gray-500">
              <Show when={workspaceName()}>
                {(name) => (
                  <>This invite was sent to someone else, but you're already a member of {name()}.</>
                )}
              </Show>
            </span>
            <div class="mt-2 flex flex-col sm:flex-row gap-2">
              <Button size="small" color="primary" onClick={goToWorkspace}>
                Go to workspace
              </Button>
              <Button size="small" variant="outlined" text="soft" onClick={goToHome}>
                Go home
              </Button>
            </div>
          </Match>
          <Match when={status() === "was-removed"}>
            <div class="h-12 w-12 i-lucide:user-minus text-amber-500" />
            <span class="text-lg font-medium">No longer a member</span>
            <span class="text-sm text-gray-400 dark:text-gray-500">{errorMessage()}</span>
            <div class="mt-2 flex flex-col sm:flex-row gap-2">
              <Button size="small" color="primary" onClick={goToHome}>
                Go to home
              </Button>
              <Button size="small" variant="outlined" text="soft" link={signInLink()}>
                Switch account
              </Button>
            </div>
          </Match>
          <Match when={status() === "error"}>
            <div class="h-12 w-12 i-lucide:x-circle text-red-500" />
            <span class="text-lg font-medium">Couldn't accept invite</span>
            <span class="text-sm text-gray-400 dark:text-gray-500">{errorMessage()}</span>
            <div class="mt-2 flex flex-col sm:flex-row gap-2">
              <Show when={canSwitchAccount()}>
                <Button size="small" color="primary" link={switchAccountLink()}>
                  Sign in with another account
                </Button>
              </Show>
              <Button size="small" variant="outlined" text="soft" link={signInLink()}>
                Go to sign in
              </Button>
            </div>
          </Match>
        </Switch>
      </div>
    </div>
  );
};

export default InvitePage;
