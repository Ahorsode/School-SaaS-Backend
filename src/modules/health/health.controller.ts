import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TenantDb } from '../../database/tenant-db.service.js';

export interface HealthStatus {
  status: 'ok';
}

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly db: TenantDb) {}

  /** Liveness: the API process is up. Touches nothing else. */
  @Get()
  check(): HealthStatus {
    return { status: 'ok' };
  }

  /** Readiness: the API can reach the database. */
  @Get('ready')
  async ready(): Promise<HealthStatus> {
    try {
      await this.db.ping();
      return { status: 'ok' };
    } catch (error) {
      this.logger.error(
        `Database readiness check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
  }
}
