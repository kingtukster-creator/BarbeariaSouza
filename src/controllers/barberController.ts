// =============================================================
// Controller: Barbers (GET /api/v1/barbers)
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import * as barberService from "../services/barberService";

export const listBarbers = wrap(async (_req: Request, res: Response) => {
  const barbers = await barberService.listActiveBarbers();
  res.status(200).json({ success: true, data: barbers });
});
