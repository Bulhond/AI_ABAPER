import { Module } from '@nestjs/common';
import { SapAdtService } from './sap-adt.service';
import { SapAdtTools } from './sap-adt.tools';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [LlmModule],
  providers: [SapAdtService, SapAdtTools],
  exports: [SapAdtService, SapAdtTools],
})
export class SapAdtModule {}
