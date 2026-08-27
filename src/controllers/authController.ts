// =============================================================
// Controller: Auth (login + refresh + logout) - admin
// =============================================================
import { Request, Response } from "express";
import { wrap } from "../middleware/errorHandler";
import { loginSchema, refreshTokenSchema } from "../utils/validators";
import * as authService from "../services/authService";
import { rotateRefreshToken, revokeAllSubjectRefreshTokens } from "../services/tokenService";
import { prisma } from "../config/prisma";

// POST /api/v1/auth/login
export const login = wrap(async (req: Request, res: Response) => {
  const parsed = loginSchema.parse(req.body);
  const result = await authService.login(parsed.username, parsed.password);
  res.status(200).json({ success: true, data: result });
});

// POST /api/v1/auth/refresh  body: { refresh_token }
export const refresh = wrap(async (req: Request, res: Response) => {
  const parsed = refreshTokenSchema.parse(req.body);
  const result = await rotateRefreshToken(parsed.refresh_token, "admin");
  // Reconstroi o objeto user a partir dos extras
  const admin = await prisma.adminUser.findUnique({ where: { id: result.subjectId } });
  res.status(200).json({
    success: true,
    data: {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      expires_at: result.expires_at,
      user: admin ? { id: admin.id, username: admin.username, name: admin.name, role: admin.role } : null
    }
  });
});

// POST /api/v1/auth/logout  body: { refresh_token? }
export const logout = wrap(async (req: Request, res: Response) => {
  const refresh_token = (req.body && req.body.refresh_token) || "";
  if (refresh_token && req.user) {
    await revokeAllSubjectRefreshTokens(req.user.sub, "admin");
  }
  res.status(200).json({ success: true, message: "Logout efetuado" });
});
