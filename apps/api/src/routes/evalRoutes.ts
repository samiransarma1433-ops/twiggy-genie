
import { Router } from "express";
import { createToken } from "../controllers/tokenController.js";

const router = Router();

// POST /api/eval/token
router.post("/token", createToken);

export default router;
