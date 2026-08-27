// =============================================================
// Controller: Availability (GET /api/v1/availability)
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import { availabilityQuerySchema } from "../utils/validators";
import { getAvailability } from "../services/availabilityService";

export const listAvailability = wrap(async (req: Request, res: Response) => {
  const parsed = availabilityQuerySchema.parse(req.query);
  const slots = await getAvailability(parsed.barber_id, parsed.service_id, parsed.date);
  res.status(200).json({ success: true, data: slots });
});
