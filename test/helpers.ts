import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import type { Role } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

export const PASSWORD = 'clave-de-prueba';

export async function createApp() {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
  await app.init();
  const prisma = app.get(PrismaService);
  return { app, prisma };
}

/** Deja la base vacía, salvo la tabla de migraciones. */
export async function resetDatabase(prisma: PrismaService) {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

export async function createUser(prisma: PrismaService, email: string, memberships: Record<string, Role>) {
  const user = await prisma.user.create({
    // Costo bajo de bcrypt: en los tests importa la velocidad, no la resistencia.
    data: { email, name: email.split('@')[0], passwordHash: await bcrypt.hash(PASSWORD, 4) },
  });
  for (const [businessId, role] of Object.entries(memberships)) {
    await prisma.membership.create({ data: { userId: user.id, businessId, role } });
  }
  return user;
}

/** Cliente HTTP con la sesión iniciada como ese usuario y un negocio activo. */
export async function sessionFor(app: NestExpressApplication, email: string) {
  const res = await request(app.getHttpServer()).post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  const token: string = res.body.accessToken;
  const server = app.getHttpServer();
  const as = (business?: string) => {
    const withHeaders = (req: request.Test) => {
      req.set('Authorization', `Bearer ${token}`);
      if (business) req.set('X-Business', business);
      return req;
    };
    return {
      get: (path: string) => withHeaders(request(server).get(`/api${path}`)),
      post: (path: string, body: object = {}) => withHeaders(request(server).post(`/api${path}`)).send(body),
      patch: (path: string, body: object = {}) => withHeaders(request(server).patch(`/api${path}`)).send(body),
      delete: (path: string) => withHeaders(request(server).delete(`/api${path}`)),
    };
  };
  return { token, user: res.body.user, as };
}
