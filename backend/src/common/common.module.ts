import { Global, Module } from '@nestjs/common';
import { CryptoService } from './utils/crypto';
import { PeriodGuardService } from './utils/period-guard.service';
import { SequenceService } from './utils/sequence.service';

@Global()
@Module({
  providers: [SequenceService, PeriodGuardService, CryptoService],
  exports: [SequenceService, PeriodGuardService, CryptoService],
})
export class CommonModule {}
