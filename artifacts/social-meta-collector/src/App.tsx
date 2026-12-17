import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setAuthTokenGetter, setWorkspaceGetter } from "@workspace/api-client-react";
import { getWorkspaceId } from "@/lib/api-url";

setAuthTokenGetter(() => localStorage.getItem("smc_token"));
setWorkspaceGetter(getWorkspaceId);
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/context/theme";
import { AuthProvider } from "@/context/auth";
import { WorkspaceProvider } from "@/context/workspace";
import { ProtectedRoute, PublicOnlyRoute } from "@/components/protected-route";
import NotFound from "@/pages/not-found";
import { Layout } from "@/components/layout";
import LandingPage from "@/pages/landing";
import Dashboard from "@/pages/dashboard";
import YouTubePage from "@/pages/youtube";
import InstagramPage from "@/pages/instagram";
import FacebookPage from "@/pages/facebook";
import TikTokPage from "@/pages/tiktok";
import TwitterPage from "@/pages/twitter";
import Reports from "@/pages/reports";
import ComparatorPage from "@/pages/comparator";
import AlertsPage from "@/pages/alerts";
import SchedulerPage from "@/pages/scheduler";
import Connections from "@/pages/connections";
import FetchPage from "@/pages/fetch";
import LoginPage from "@/pages/login";
import InvitePage from "@/pages/invite";
import WorkspaceMembersPage from "@/pages/workspace-members";
import ArticlesPage from "@/pages/knowledge/articles";
import { ArticleDetailPage } from "@/pages/knowledge/articles";
import VideosPage from "@/pages/knowledge/videos";
import GuidePage from "@/pages/knowledge/guide";
import GlossaryPage from "@/pages/knowledge/glossary";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Do not retry client errors (404 not_connected, 403, ...): they will not change.
      retry: (failureCount, error) => {
        const status = (error as { status?: number } | null)?.status;
        if (typeof status === "number" && status >= 400 && status < 500) return false;
        return failureCount < 3;
      },
    },
  },
});

function Router() {
  return (
    <Switch>
      {/* Public routes */}
      <Route path="/" component={LandingPage} />
      <Route path="/login">
        <PublicOnlyRoute redirectTo="/dashboard">
          <LoginPage />
        </PublicOnlyRoute>
      </Route>

      <Route path="/convite/:token" component={InvitePage} />

      {/* Protected app routes */}
      <Route>
        <ProtectedRoute>
          <Layout>
            <Switch>
              <Route path="/dashboard" component={Dashboard} />
              <Route path="/youtube" component={YouTubePage} />
              <Route path="/instagram" component={InstagramPage} />
              <Route path="/facebook" component={FacebookPage} />
              <Route path="/tiktok" component={TikTokPage} />
              <Route path="/twitter" component={TwitterPage} />
              <Route path="/reports" component={Reports} />
              <Route path="/comparator" component={ComparatorPage} />
              <Route path="/alerts" component={AlertsPage} />
              <Route path="/scheduler" component={SchedulerPage} />
              <Route path="/connections" component={Connections} />
              <Route path="/fetch" component={FetchPage} />
              <Route path="/articles" component={ArticlesPage} />
              <Route path="/articles/:id">
                {(params) => <ArticleDetailPage articleId={params.id} />}
              </Route>
              <Route path="/videos" component={VideosPage} />
              <Route path="/guide" component={GuidePage} />
              <Route path="/glossary" component={GlossaryPage} />
              <Route path="/workspace/membros" component={WorkspaceMembersPage} />
              <Route component={NotFound} />
            </Switch>
          </Layout>
        </ProtectedRoute>
      </Route>
    </Switch>
  );
}

function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <AuthProvider>
              <WorkspaceProvider>
                <Router />
              </WorkspaceProvider>
            </AuthProvider>
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
