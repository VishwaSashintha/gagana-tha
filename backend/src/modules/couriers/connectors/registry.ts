import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error';
import { ErrorCodes } from '../../../common/errors/error-codes';
import { CourierCapabilities, CourierConnector } from './connector.interface';
import { MockCourierConnector } from './mock/mock.connector';

export interface ConnectorDescriptor {
  key: string;
  name: string;
  capabilities: CourierCapabilities;
}

@Injectable()
export class ConnectorRegistry {
  private readonly connectors = new Map<string, CourierConnector>();

  constructor(private readonly mockConnector: MockCourierConnector) {
    this.register(this.mockConnector);
  }

  register(connector: CourierConnector): void {
    this.connectors.set(connector.key, connector);
  }

  has(key?: string | null): boolean {
    return Boolean(key && this.connectors.has(key));
  }

  find(key?: string | null): CourierConnector | null {
    if (!key) return null;
    return this.connectors.get(key) ?? null;
  }

  get(key: string): CourierConnector {
    const found = this.connectors.get(key);
    if (!found) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Courier connector '${key}' is not registered`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return found;
  }

  listDescriptors(): ConnectorDescriptor[] {
    return Array.from(this.connectors.values()).map((c) => ({
      key: c.key,
      name: c.name,
      capabilities: { ...c.capabilities },
    }));
  }
}
