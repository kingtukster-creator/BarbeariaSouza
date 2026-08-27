// =============================================================
// Controller: Services (GET /api/v1/services)
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import * as serviceService from "../services/serviceService";

export const listServices = wrap(async (_req: Request, res: Response) => {
  const services = await serviceService.listServices();
  res.status(200).json({ success: true, data: services });
});
