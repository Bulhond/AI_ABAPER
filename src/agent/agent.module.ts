import { Module } from '@nestjs/common';
import { AgentService } from './agent.service';
import { SapAdtModule } from '../sap-adt/sap-adt.module';
import { LlmModule } from '../llm/llm.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [SapAdtModule, LlmModule, StorageModule],
  providers: [AgentService],
  exports: [AgentService],
})
export class AgentModule {}
