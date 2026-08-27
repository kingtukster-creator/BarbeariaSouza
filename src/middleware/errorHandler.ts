// =============================================================
// Middleware de tratamento centralizado de erros
// Mapeia AppError e ZodError para respostas HTTP padronizadas
// =============================================================
import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError";

type ResBody = { success: boolean; message: string; details?: unknown };

export function errorHandler(err: unknown, _req: Request, res: Response<ResBody>, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, details: err.details });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ success: false, message: "Erro de validacao", details: err.flatten() });
  }
  console.error("[errorHandler] nao tratado:", err);
  return res.status(500).json({ success: false, message: "Erro interno do servidor" });
}

// Wrap para capturar erros async em rotas sem try/catch
export const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req, res, next)).catch(next);
