// =============================================================
// Middleware 404 para rotas inexistentes
// =============================================================
import { Request, Response } from "express";
export function notFound(_req: Request, res: Response) {
  res.status(404).json({ success: false, message: "Recurso nao encontrado" });
}
