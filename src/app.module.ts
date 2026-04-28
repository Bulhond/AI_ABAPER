import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SapAdtModule } from './sap-adt/sap-adt.module';
import { LlmModule } from './llm/llm.module';
import { AgentModule } from './agent/agent.module';
import { ChatModule } from './chat/chat.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    SapAdtModule,
    LlmModule,
    AgentModule,
    ChatModule,
  ],
})
export class AppModule {}
