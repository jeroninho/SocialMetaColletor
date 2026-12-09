import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import oauthRouter from "./oauth";
import usersRouter from "./users";
import youtubeRouter from "./youtube";
import instagramRouter from "./instagram";
import facebookRouter from "./facebook";
import tiktokRouter from "./tiktok";
import twitterRouter from "./twitter";
import dashboardRouter from "./dashboard";
import comparatorRouter from "./comparator";
import alertsRouter from "./alerts";
import schedulerRouter from "./scheduler";
import fetchMetadataRouter from "./fetch-metadata";
import webhooksRouter from "./webhooks";
import workspacesRouter from "./workspaces";
import invitesRouter from "./invites";
import oauthCredentialsRouter from "./oauth-credentials";
import { optionalAuth, authMiddleware } from "../middleware/auth.js";
import { workspaceContext } from "../middleware/workspace.js";

const router: IRouter = Router();

router.use(healthRouter);

router.use(webhooksRouter);

router.use(oauthRouter);

router.use(optionalAuth);

router.use(authRouter);
router.use(usersRouter);

// oauth-credentials is admin-only (per-route adminMiddleware), outside workspace scope
router.use(oauthCredentialsRouter);

// Workspace/invite routes: :id in the URL is the source of truth, so they sit before workspaceContext
router.use(workspacesRouter);
router.use(invitesRouter);

router.use(workspaceContext);

router.use(youtubeRouter);
router.use(instagramRouter);
router.use(facebookRouter);
router.use(tiktokRouter);
router.use(twitterRouter);
router.use(dashboardRouter);
router.use(comparatorRouter);
router.use(alertsRouter);
router.use(schedulerRouter);
router.use(fetchMetadataRouter);

export { optionalAuth };
export default router;
