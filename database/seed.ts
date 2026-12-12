import 'dotenv/config';
import { randomBytes, scryptSync } from 'node:crypto';
import { PrismaClient, UserRole, LoginIdentifierType } from '@prisma/client';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

const prisma = new PrismaClient();

async function main() {
  let account = await prisma.account.findFirst({
    where: { name: 'MeadowKart' },
  });

  if (!account) {
    account = await prisma.account.create({
      data: {
        name: 'MeadowKart',
        siteUrl: process.env.SITE_URL || 'https://app.meadowkart.com',
        defaultCurrency: 'INR',
        idleTimeoutMinutes: 60,
        fixedLogoutMinutes: null,
        numberMaskingEnabled: false,
        maxActiveChatsEnabled: true,
        maxActiveChatsPerAgent: 10,
        roundRobinTimeoutSeconds: 120,
      },
    });
  }

  const existingAdmin = await prisma.user.findUnique({
    where: { username: 'admin' },
  });

  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        accountId: account.id,
        fullName: 'MeadowKart Admin',
        identifierType: LoginIdentifierType.USERNAME,
        username: 'admin',
        email: 'admin@meadowkart.com',
        passwordHash: hashPassword('admin123'),
        role: UserRole.ADMIN,
        permissions: {},
        maxDevices: 5,
        roundRobinEnabled: false,
        isActive: true,
      },
    });
  }

  const existingPipeline = await prisma.pipeline.findFirst({
    where: { accountId: account.id },
  });

  if (!existingPipeline) {
    const pipeline = await prisma.pipeline.create({
      data: {
        accountId: account.id,
        name: 'MeadowKart Sales Pipeline',
      },
    });

    const stages = [
      { name: 'New Lead', color: '#006B2B', position: 0 },
      { name: 'Qualified', color: '#eab308', position: 1 },
      { name: 'Proposal Sent', color: '#f97316', position: 2 },
      { name: 'Negotiation', color: '#8b5cf6', position: 3 },
      { name: 'Won', color: '#22c55e', position: 4 },
    ];

    for (const s of stages) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId: pipeline.id,
          name: s.name,
          color: s.color,
          position: s.position,
        },
      });
    }
  }

  console.log('Seeded MeadowKart CRM: username=admin, password=admin123');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
