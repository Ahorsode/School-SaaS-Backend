import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantDb } from '../../database/tenant-db.service.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  let controller: HealthController;
  const db = { ping: vi.fn<() => Promise<void>>() };

  beforeEach(async () => {
    db.ping.mockReset();
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: TenantDb, useValue: db }],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('reports ok', () => {
    expect(controller.check()).toEqual({ status: 'ok' });
  });

  it('reports ready when the database answers', async () => {
    db.ping.mockResolvedValue();
    await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
  });

  it('returns 503 when the database is unreachable', async () => {
    db.ping.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(controller.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
