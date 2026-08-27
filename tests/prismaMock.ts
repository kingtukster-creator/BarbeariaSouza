// =============================================================
// Helper de testes: cria um mock do PrismaClient para uso em
// tests de services isolados (sem banco real).
// Uso:
//   const { prismaMock, resetPrismaMock } = require('./prismaMock');
//   vi.mock("../config/prisma", () => ({ prisma: prismaMock }));
// =============================================================
import { vi } from "vitest";

type ModelName = "service" | "barber" | "appointment" | "adminUser" | "client" | "refreshToken";

// Cada modelo tem seus metodos mockados. Os testes podem sobrescrever
// implementations com vi.fn().mockResolvedValue(...) etc.
function createModelMock() {
  return {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
    delete: vi.fn(),
    count: vi.fn()
  };
}

export function createPrismaMock() {
  const models: Record<ModelName, ReturnType<typeof createModelMock>> = {
    service: createModelMock(),
    barber: createModelMock(),
    appointment: createModelMock(),
    adminUser: createModelMock(),
    client: createModelMock(),
    refreshToken: createModelMock()
  };
  return models;
}

export type PrismaMock = ReturnType<typeof createPrismaMock>;

export function resetPrismaMock(mock: PrismaMock) {
  Object.values(mock).forEach((m) => {
    Object.values(m).forEach((fn) => {
      if (typeof (fn as any).mockReset === "function") (fn as any).mockReset();
    });
  });
}
