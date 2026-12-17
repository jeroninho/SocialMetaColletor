import { Router, type Response } from "express";
import { authMiddleware } from "../middleware/auth.js";
import { InviteError, acceptInvite, previewInvite } from "../services/invites.js";

const router = Router();

function handleInviteError(err: unknown, res: Response): boolean {
  if (err instanceof InviteError) {
    res.status(err.status).json({ error: err.code });
    return true;
  }
  return false;
}

router.get("/invites/:token", async (req, res) => {
  try {
    const preview = await previewInvite(String(req.params["token"]));
    res.json(preview);
  } catch (err) {
    if (handleInviteError(err, res)) return;
    req.log.error({ err }, "Error previewing invite");
    res.status(500).json({ error: "internal_error" });
  }
});

router.post("/invites/:token/accept", authMiddleware, async (req, res) => {
  try {
    const result = await acceptInvite(String(req.params["token"]), req.user!.sub);
    res.json(result);
  } catch (err) {
    if (handleInviteError(err, res)) return;
    req.log.error({ err }, "Error accepting invite");
    res.status(500).json({ error: "internal_error" });
  }
});

export default router;
