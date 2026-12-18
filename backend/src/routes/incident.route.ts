import { Router } from "express";
import { getIncident, listIncidents } from "../controllers/incident.controller.js";

const router = Router();

// GET /api/incidents?status=open|resolved&apiConfigId=...&limit=50
router.get("/", listIncidents);
// GET /api/incidents/:id
router.get("/:id", getIncident);

export default router;
