// =============================================================
// Seed - Popula o banco com 5 servicos, 1 barbeira (Aline De
// Souza) e um usuario administrativo (login do painel /admin).
// Executar: npm run seed
// =============================================================
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("[seed] Limpando dados antigos...");
  await prisma.appointment.deleteMany();
  await prisma.service.deleteMany();
  await prisma.barber.deleteMany();
  await prisma.adminUser.deleteMany();
  await prisma.client.deleteMany();
  // Limpa tabelas do Clube VIP tambem (ordem: subscriptions primeiro, depois plans)
  await prisma.clientSubscription.deleteMany();
  await prisma.subscriptionPlan.deleteMany();

  console.log("[seed] Criando servicos...");
  const services = await Promise.all([
    prisma.service.create({
      data: {
        title: "Cabelo",
        price: 25.0,
        duration_minutes: 30,
        description: "Corte masculino com finalizacao e acabamento."
      }
    }),
    prisma.service.create({
      data: {
        title: "Barba",
        price: 15.0,
        duration_minutes: 20,
        description: "Modelagem de barba com toalha quente e oleos."
      }
    }),
    prisma.service.create({
      data: {
        title: "Cabelo + Barba",
        price: 35.0,
        duration_minutes: 50,
        description: "Combinacao de corte e modelagem de barba.",
        // Pacote combo: aparece no agendamento avulso, mas NAO no Clube VIP
        is_combo: true
      }
    }),
    prisma.service.create({
      data: {
        title: "Sobrancelha",
        price: 5.0,
        duration_minutes: 10,
        description: "Design e alinhamento de sobrancelhas."
      }
    }),
    prisma.service.create({
      data: {
        title: "Pezinho",
        price: 15.0,
        duration_minutes: 20,
        description: "Acabamento e alinhamento do contorno do cabelo na nuca e laterais."
      }
    })
  ]);

  console.log("[seed] Criando barbeira...");
  const barbers = await Promise.all([
    prisma.barber.create({
      data: {
        name: "Aline De Souza",
        specialty: "Barbeira Principal",
        avatar_url: "/assets/barbeiros/aline.jpeg",
        is_active: true
      }
    })
  ]);

  console.log("[seed] Criando usuario administrativo...");
  const hashed = await bcrypt.hash("Souzagomes211!", 10);
  const admin = await prisma.adminUser.create({
    data: {
      username: "admin",
      password: hashed,
      name: "Administrador",
      role: "admin",
      is_active: true
    }
  });

  console.log("[seed] Concluido com sucesso!");
  console.table(services.map(s => ({ id: s.id, titulo: s.title, preco: s.price, duracao: s.duration_minutes })));
  console.table(barbers.map(b => ({ id: b.id, nome: b.name, especialidade: b.specialty })));
  console.log(`[seed] Admin criado -> usuario: '${admin.username}'  senha: 'Souzagomes211!'`);

  // Cliente demo (opcional)
  // Senha atende a nova politica forte (8+ chars, maiuscula, minuscula, numero e simbolo).
  const demoClient = await prisma.client.upsert({
    where: { email: "joao@exemplo.com" },
    update: {},
    create: {
      name: "Joao Exemplo",
      email: "joao@exemplo.com",
      password: await bcrypt.hash("Cliente@123", 10),
      phone: "(11) 99999-0000"
    }
  });
  console.log(`[seed] Cliente demo -> email: '${demoClient.email}'  senha: 'Cliente@123'`);

  // =============================================================
  // Clube VIP — Planos Template (Montagem Dinâmica)
  //
  // NOVO FLUXO: 2 templates (Mensal / Trimestral). Cliente escolhe
  // o ciclo + serviços. Backend calcula preço com descontos.
  //   - Mensal:    ciclo de 30 dias, sem desconto extra.
  //   - Trimestral: ciclo de 90 dias, 10% OFF no preço final.
  // =============================================================
  console.log("[seed] Criando planos do Clube VIP...");
  const plans = await Promise.all([
    prisma.subscriptionPlan.create({
      data: {
        name: "VIP Mensal",
        plan_cycle: "MENSAL",
        description: "Monte seu plano com os serviços que você ama. Cancele quando quiser.",
        duration_days: 30,
        discount_pct: 0,
        sort_order: 1,
        is_active: true
      }
    }),
    prisma.subscriptionPlan.create({
      data: {
        name: "VIP Trimestral",
        plan_cycle: "TRIMESTRAL",
        description: "Melhor custo-benefício. 3 meses com 10% OFF + combo de serviços.",
        duration_days: 90,
        discount_pct: 0.10,
        sort_order: 2,
        is_active: true
      }
    })
  ]);
  console.log("[seed] Planos VIP criados:", plans.map(p => `${p.name} (${p.plan_cycle})`).join(", "));
  console.table(plans.map(p => ({ id: p.id, nome: p.name, ciclo: p.plan_cycle, duracao_dias: p.duration_days, desc_ciclo: p.discount_pct })));
}

main()
  .catch((e) => {
    console.error("[seed] ERRO:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
